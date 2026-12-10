#!/usr/bin/env python3
"""Review hochladen: aktuelle Timeline rendern und zu Review laden.

Läuft in Resolve Studio über Workspace → Scripts → Utility. Ziel ist eine neue
Version eines Videos, ein neues Video in einem Projekt, ein neues Video in einem
neuen Projekt oder ein Einzelnes Video. Spec: docs/specs/2026-12-10-resolve-anbindung-design.md
"""

import os
import shutil
import subprocess
import sys
import tempfile
import traceback

LIB = os.path.expanduser("~/Library/Application Support/review-resolve/lib")
if LIB not in sys.path:
    sys.path.insert(0, LIB)

import review_api as api  # noqa: E402
import review_core as core  # noqa: E402
import review_state as st  # noqa: E402

CACHE = os.path.expanduser("~/Library/Caches/review-resolve")

# Ob Resolve MarkIn in der Render-Job-Info absolut zählt (inklusive Timeline-Start).
# core.mark_in_is_absolute() erkennt das meist selbst. Die Konstante gilt nur, wenn
# beide Deutungen passen. Bestätigt der erste Test in Resolve (Bauplan Task 11).
MARK_IN_ABSOLUTE = True

TARGET_VERSION = "Neue Version von …"
TARGET_VIDEO = "Neues Video"


def get_resolve():
    r = globals().get("resolve")
    if r is None:
        r = bmd.scriptapp("Resolve")  # noqa: F821  (bmd gibt es nur in Resolve)
    return r


def get_fusion():
    f = globals().get("fusion") or globals().get("fu")
    if f is None:
        f = bmd.scriptapp("Fusion")  # noqa: F821
    return f


resolve = get_resolve()
fusion = get_fusion()
ui = fusion.UIManager
disp = bmd.UIDispatcher(ui)  # noqa: F821


# ---------- Kleine Fenster ----------

def ask(title, text, buttons):
    """Fenster mit Text und Knöpfen. Rückgabe: Text des gedrückten Knopfs oder None."""
    result = {"value": None}
    ids = ["B%d" % i for i in range(len(buttons))]
    win = disp.AddWindow(
        {"ID": "ReviewAsk", "WindowTitle": title, "Geometry": [300, 300, 480, 180]},
        [ui.VGroup({"Spacing": 10}, [
            ui.Label({"Text": text, "WordWrap": True, "Alignment": {"AlignTop": True}}),
            ui.HGroup({"Weight": 0}, [ui.HGap()] + [ui.Button({"ID": i, "Text": b}) for i, b in zip(ids, buttons)]),
        ])],
    )

    def make(label):
        def handler(ev):
            result["value"] = label
            disp.ExitLoop()
        return handler

    for i, b in zip(ids, buttons):
        getattr(win.On, i).Clicked = make(b)
    win.On.ReviewAsk.Close = lambda ev: disp.ExitLoop()
    win.Show()
    disp.RunLoop()
    win.Hide()
    return result["value"]


def message(title, text):
    ask(title, text, ["OK"])


def copy_to_clipboard(text):
    subprocess.run(["/usr/bin/pbcopy"], input=text.encode("utf-8"), check=False)


# ---------- Hauptfenster ----------

class Uploader:
    def __init__(self, project, timeline, client, state, links):
        self.project = project
        self.timeline = timeline
        self.client = client
        self.state = state
        self.links = links
        self.timeline_id = timeline.GetUniqueId()
        self.project_id_resolve = project.GetUniqueId()
        self.phase = "form"  # form, render, upload, done
        self.busy = False
        self.cancel_requested = False
        self.job_id = None
        self.temp_dir = None
        self.upload = None
        self.version_id = None
        self.video_id = None
        self.customer_url = None
        self.hint = None

        self.projects = core.project_choices(links)
        self.videos = core.video_choices(links)
        self.presets = list(project.GetRenderPresetList() or [])

        link = state.timeline_video(self.timeline_id)
        if link and core.find_video(links, link["video_id"]) is None:
            # Video im Papierkorb oder gelöscht: Verknüpfung verwerfen.
            state.forget_timeline(self.timeline_id)
            link = None
        self.link = link
        self.build()

    # --- Aufbau ---

    def row(self, label, widget):
        return ui.HGroup({"Weight": 0}, [ui.Label({"Text": label, "Weight": 0.3}), widget])

    def build(self):
        self.win = disp.AddWindow(
            {"ID": "ReviewUpload", "WindowTitle": "Review hochladen", "Geometry": [250, 200, 560, 470]},
            [ui.VGroup({"Spacing": 8}, [
                ui.Label({"ID": "Timeline", "Text": "Timeline: " + self.timeline.GetName(), "Weight": 0}),
                self.row("Ziel", ui.ComboBox({"ID": "Target", "Weight": 0.7})),
                self.row("Video", ui.ComboBox({"ID": "Video", "Weight": 0.7})),
                self.row("Projekt", ui.ComboBox({"ID": "Project", "Weight": 0.7})),
                self.row("Projekttitel", ui.LineEdit({"ID": "ProjectTitle", "Weight": 0.7})),
                self.row("Download", ui.ComboBox({"ID": "Download", "Weight": 0.7})),
                self.row("Passwort", ui.LineEdit({"ID": "Password", "Weight": 0.7, "EchoMode": "Password",
                                                  "PlaceholderText": "optional"})),
                self.row("Videotitel", ui.LineEdit({"ID": "VideoTitle", "Weight": 0.7})),
                self.row("Render-Preset", ui.ComboBox({"ID": "Preset", "Weight": 0.7})),
                ui.Label({"ID": "Summary", "Text": "", "Weight": 0, "WordWrap": True}),
                ui.Label({"ID": "Status", "Text": "", "Weight": 0, "WordWrap": True}),
                ui.VGap(),
                ui.HGroup({"Weight": 0}, [
                    ui.Button({"ID": "Copy", "Text": "Link kopieren"}),
                    ui.HGap(),
                    ui.Button({"ID": "Cancel", "Text": "Abbrechen"}),
                    ui.Button({"ID": "Go", "Text": "Rendern und hochladen"}),
                ]),
            ])],
        )
        it = self.items = self.win.GetItems()

        targets = [TARGET_VERSION, TARGET_VIDEO] if self.link else [TARGET_VIDEO, TARGET_VERSION]
        if not self.videos:
            targets = [TARGET_VIDEO]
        it["Target"].AddItems(targets)
        it["Video"].AddItems([label for label, _ in self.videos])
        it["Project"].AddItems([label for label, _ in self.projects])
        it["Download"].AddItems([label for label, _ in core.DOWNLOAD_CHOICES])
        it["Preset"].AddItems(self.presets)
        it["ProjectTitle"].Text = self.project.GetName()
        it["VideoTitle"].Text = self.timeline.GetName()
        it["Copy"].Enabled = False

        if self.link:
            for i, (_, vid) in enumerate(self.videos):
                if vid == self.link["video_id"]:
                    it["Video"].CurrentIndex = i
        remembered = self.state.project_for(self.project_id_resolve)
        for i, (_, pid) in enumerate(self.projects):
            if remembered is not None and pid == remembered:
                it["Project"].CurrentIndex = i
        last = self.state.config().get("last_preset")
        if last in self.presets:
            it["Preset"].CurrentIndex = self.presets.index(last)

        on = self.win.On
        on.ReviewUpload.Close = self.on_close
        on.Cancel.Clicked = self.on_close
        on.Go.Clicked = self.on_go
        on.Copy.Clicked = lambda ev: copy_to_clipboard(self.customer_url or "")
        for wid in ("Target", "Video", "Project"):
            getattr(on, wid).CurrentIndexChanged = lambda ev: self.refresh()
        for wid in ("ProjectTitle", "VideoTitle"):
            getattr(on, wid).TextChanged = lambda ev: self.refresh()

        self.timer = ui.Timer({"ID": "ReviewTick", "Interval": 300})
        # Timer-Ereignisse kommen nur über disp.On.Timeout an, die Id steht in ev["who"]
        # (in Resolve 21.2 geprüft). disp.On.<Id>.Timeout löst nie aus.
        disp.On.Timeout = self.on_tick
        self.refresh()

    # --- Werte ---

    def target(self):
        return self.items["Target"].CurrentText

    def chosen_video(self):
        i = self.items["Video"].CurrentIndex
        return self.videos[i][1] if 0 <= i < len(self.videos) else None

    def chosen_project(self):
        i = self.items["Project"].CurrentIndex
        return self.projects[i] if 0 <= i < len(self.projects) else (core.SINGLE_VIDEO, None)

    def refresh(self):
        if self.phase != "form":
            return
        it = self.items
        is_version = self.target() == TARGET_VERSION
        label, pid = self.chosen_project()
        new_project = (not is_version) and pid == "new"
        it["Video"].Enabled = is_version
        it["Project"].Enabled = not is_version
        it["VideoTitle"].Enabled = not is_version
        for wid in ("ProjectTitle", "Download", "Password"):
            it[wid].Enabled = new_project
        if is_version:
            text = core.summary_new_version(self.links, self.chosen_video())
        else:
            text = core.summary_new_video(label, it["ProjectTitle"].Text, it["VideoTitle"].Text)
        it["Summary"].Text = text
        it["Go"].Enabled = bool(self.presets) and self.form_error() is None
        it["Status"].Text = self.form_error() or ""

    def form_error(self):
        if not self.presets:
            return "Keine Render-Presets im Projekt. Bitte auf der Deliver-Seite ein Preset anlegen."
        if self.target() == TARGET_VERSION:
            return None if self.chosen_video() is not None else "Bitte ein Video wählen."
        if not self.items["VideoTitle"].Text.strip():
            return "Bitte einen Videotitel angeben."
        if self.chosen_project()[1] == "new" and not self.items["ProjectTitle"].Text.strip():
            return "Bitte einen Projekttitel angeben."
        return None

    def status(self, text):
        self.items["Status"].Text = text

    def lock_form(self):
        for wid in ("Target", "Video", "Project", "ProjectTitle", "Download", "Password", "VideoTitle", "Preset", "Go"):
            self.items[wid].Enabled = False

    # --- Ereignisse ---

    def on_close(self, ev):
        if self.phase == "render":
            self.cancel_requested = True
            self.status("Rendern wird abgebrochen …")
            return
        if self.phase == "upload":
            self.cancel_requested = True
            self.status("Upload wird nach dem aktuellen Stück angehalten …")
            return
        disp.ExitLoop()

    def on_go(self, ev):
        if self.phase != "form" or self.form_error():
            return
        self.lock_form()
        try:
            self.start_render()
        except Exception as e:  # noqa: BLE001
            self.fail("Rendern ließ sich nicht starten: %s" % e)

    def on_tick(self, ev):
        if ev is not None and hasattr(ev, "get") and ev.get("who") not in (None, "ReviewTick"):
            return
        if self.busy:
            return
        self.busy = True
        try:
            if self.phase == "render":
                self.tick_render()
            elif self.phase == "upload":
                self.tick_upload()
        except api.UploadCancelled:
            pass
        except api.ApiError as e:
            if self.phase == "upload":
                self.stop_upload("Upload unterbrochen: %s" % e)
            else:
                self.cleanup_render()
                self.fail("Fehler: %s" % e)
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            self.fail("Fehler: %s" % e)
        finally:
            self.busy = False

    # --- Rendern ---

    def start_render(self):
        preset = self.items["Preset"].CurrentText
        self.state.set_last_preset(preset)
        if not self.project.LoadRenderPreset(preset):
            raise RuntimeError("Preset %r ließ sich nicht laden." % preset)
        os.makedirs(CACHE, exist_ok=True)
        self.temp_dir = tempfile.mkdtemp(prefix="render-", dir=CACHE)
        title = self.items["VideoTitle"].Text if self.target() == TARGET_VIDEO else self.timeline.GetName()
        if not self.project.SetRenderSettings({"TargetDir": self.temp_dir, "CustomName": core.render_name(title, self.timeline.GetName())}):
            raise RuntimeError("Render-Einstellungen ließen sich nicht setzen.")
        self.job_id = self.project.AddRenderJob()
        if not self.job_id:
            raise RuntimeError("Resolve hat keinen Render-Job angelegt.")
        if not self.project.StartRendering([self.job_id], False):
            raise RuntimeError("Resolve hat das Rendern nicht gestartet.")
        self.phase = "render"
        self.status("Rendern …")
        self.timer.Start()

    def tick_render(self):
        if self.cancel_requested:
            self.project.StopRendering()
            self.cleanup_render()
            self.phase = "form"
            self.cancel_requested = False
            self.timer.Stop()
            self.status("Rendern abgebrochen. In Review ist nichts entstanden.")
            self.refresh_after_cancel()
            return
        st_ = self.project.GetRenderJobStatus(self.job_id) or {}
        state = st_.get("JobStatus", "")
        if state == "Complete":
            self.after_render()
        elif state in ("Failed", "Cancelled"):
            err = st_.get("Error") or state
            self.cleanup_render()
            self.timer.Stop()
            self.fail("Rendern fehlgeschlagen: %s" % err)
        else:
            self.status("Rendern … %d %%" % int(st_.get("CompletionPercentage") or 0))

    def job_info(self):
        for job in self.project.GetRenderJobList() or []:
            if job.get("JobId") == self.job_id:
                return job
        return {}

    def rendered_file(self, job):
        path = os.path.join(job.get("TargetDir") or self.temp_dir, job.get("OutputFilename") or "")
        if os.path.isfile(path):
            return path
        files = [os.path.join(self.temp_dir, f) for f in os.listdir(self.temp_dir) if not f.startswith(".")]
        files = [f for f in files if os.path.isfile(f)]
        if len(files) == 1:
            return files[0]
        raise RuntimeError("Gerenderte Datei nicht gefunden in %s." % self.temp_dir)

    def fps_and_start(self, job):
        """Framerate und Render-Start. Bei Drop-Frame (None, None) mit Hinweis."""
        fps = job.get("FrameRate") or self.timeline.GetSetting("timelineFrameRate")
        try:
            fps = float(str(fps).replace(",", "."))
        except (TypeError, ValueError):
            return None, None, "Framerate unbekannt, Marker später nicht möglich."
        if str(self.timeline.GetSetting("timelineDropFrameTimecode")) == "1":
            return None, None, "Drop-Frame-Timeline: Marker später nicht möglich."
        start = job.get("TimelineStartTimecode") or self.timeline.GetStartTimecode()
        try:
            mark_in = job.get("MarkIn")
            absolute = MARK_IN_ABSOLUTE
            if mark_in is not None:
                absolute = core.mark_in_is_absolute(mark_in, self.timeline.GetStartFrame(),
                                                    self.timeline.GetEndFrame(), MARK_IN_ABSOLUTE)
            return fps, core.render_start_tc(start, mark_in, fps, absolute), None
        except core.TimecodeError as e:
            return fps, None, str(e)

    def after_render(self):
        self.timer.Stop()
        job = self.job_info()
        path = self.rendered_file(job)
        fps, start_tc, hint = self.fps_and_start(job)
        if start_tc is None:
            fps = None
        filename = os.path.basename(path)

        self.status("Lege in Review an …")
        try:
            resp, title = self.create_in_review(filename, fps, start_tc)
        except api.ApiError as e:
            self.cleanup_render()
            self.fail("Anlegen in Review fehlgeschlagen: %s\nDie gerenderte Datei ist gelöscht." % e)
            return
        self.version_id = resp["version_id"]

        self.state.set_pending(self.timeline_id, version_id=self.version_id, video_id=self.video_id,
                               title=title, path=path, temp_dir=self.temp_dir, url=self.customer_url)
        self.state.set_timeline_video(self.timeline_id, self.video_id, title)
        # Ab hier gehört die Datei dem Upload. cleanup_render() darf sie erst nach Erfolg löschen.
        self.project.DeleteRenderJob(self.job_id)
        self.job_id = None
        self.upload = api.TusUpload(path, resp["upload"],
                                    on_url=lambda u: self.state.set_pending(self.timeline_id, upload_url=u))
        self.phase = "upload"
        self.hint = hint
        self.status("Hochladen …" + ("\n" + hint if hint else ""))
        self.timer.Start()

    def create_in_review(self, filename, fps, start_tc):
        """Legt Projekt (falls neu), Video oder Version an. Rückgabe: (antwort, videotitel)."""
        if self.target() == TARGET_VERSION:
            self.video_id = self.chosen_video()
            resp = self.client.create_version(self.video_id, filename, fps, start_tc)
            self.customer_url = core.video_url(self.links, self.video_id)
            title = core.find_video(self.links, self.video_id)["title"]
        else:
            label, pid = self.chosen_project()
            title = self.items["VideoTitle"].Text.strip()
            if pid == "new":
                download = core.DOWNLOAD_CHOICES[max(0, self.items["Download"].CurrentIndex)][1]
                p = self.client.create_project(self.items["ProjectTitle"].Text.strip(), download, self.items["Password"].Text)
                pid = p["id"]
            resp = self.client.create_video(title, filename, pid, fps, start_tc)
            self.video_id = resp["id"]
            self.customer_url = resp.get("url")
            self.state.set_project_for(self.project_id_resolve, pid)
        return resp, title

    # --- Hochladen ---

    def tick_upload(self):
        if self.cancel_requested:
            self.stop_upload("Upload angehalten. Beim nächsten Start von „Review hochladen“ geht es weiter.")
            return
        more = self.upload.step()
        pct = 0 if not self.upload.size else int(100 * (self.upload.offset or 0) / self.upload.size)
        self.status("Hochladen … %d %%" % pct + ("\n" + self.hint if self.hint else ""))
        if not more:
            self.finish()

    def finish(self):
        self.timer.Stop()
        self.client.mark_uploaded(self.version_id)
        self.cleanup_render()
        self.state.clear_pending(self.timeline_id)
        self.phase = "done"
        self.items["Copy"].Enabled = True
        self.items["Cancel"].Text = "Schließen"
        self.status("Fertig. Review verarbeitet das Video jetzt.\n%s" % (self.customer_url or ""))

    def stop_upload(self, text):
        self.timer.Stop()
        self.phase = "done"
        self.cancel_requested = False
        self.items["Cancel"].Text = "Schließen"
        pending = self.state.pending(self.timeline_id) or {}
        self.status("%s\nDatei: %s" % (text, pending.get("path", "")))

    # --- Aufräumen ---

    def cleanup_render(self):
        if self.job_id:
            try:
                self.project.DeleteRenderJob(self.job_id)
            except Exception:  # noqa: BLE001
                pass
            self.job_id = None
        if self.temp_dir and os.path.isdir(self.temp_dir):
            shutil.rmtree(self.temp_dir, ignore_errors=True)
        self.temp_dir = None

    def refresh_after_cancel(self):
        for wid in ("Target", "Preset"):
            self.items[wid].Enabled = True
        self.refresh()

    def fail(self, text):
        self.timer.Stop()
        self.phase = "done"
        self.items["Cancel"].Text = "Schließen"
        self.status(text)

    def run(self):
        self.win.Show()
        disp.RunLoop()
        self.timer.Stop()
        self.win.Hide()


# ---------- Fortsetzen ----------

def resume(client, state, timeline_id, pending):
    """Angefangenen Upload fortsetzen oder verwerfen. Rückgabe: True, wenn erledigt."""
    path = pending.get("path", "")
    if not os.path.isfile(path):
        state.clear_pending(timeline_id)
        return False
    answer = ask(
        "Review hochladen",
        "Für diese Timeline gibt es einen angefangenen Upload:\n%s\n\nFortsetzen?" % os.path.basename(path),
        ["Verwerfen", "Fortsetzen"],
    )
    if answer == "Verwerfen":
        shutil.rmtree(pending.get("temp_dir") or "", ignore_errors=True)
        state.clear_pending(timeline_id)
        message("Review hochladen",
                "Verworfen. Die angefangene Version steht in Review noch auf „wird hochgeladen“. "
                "Bitte im Admin in den Papierkorb legen.")
        return False
    if answer != "Fortsetzen":
        return True
    try:
        sig = client.upload_signature(pending["version_id"])
    except api.ApiError as e:
        if e.status == 409:
            # Review hat den Upload schon. Nur noch aufräumen.
            shutil.rmtree(pending.get("temp_dir") or "", ignore_errors=True)
            state.clear_pending(timeline_id)
            message("Review hochladen", "Der Upload war schon fertig.\n%s" % (pending.get("url") or ""))
            return True
        raise
    up = api.TusUpload(path, sig, upload_url=pending.get("upload_url"),
                       on_url=lambda u: state.set_pending(timeline_id, upload_url=u))
    progress = disp.AddWindow(
        {"ID": "ReviewResume", "WindowTitle": "Review hochladen", "Geometry": [300, 300, 420, 120]},
        [ui.VGroup([ui.Label({"ID": "P", "Text": "Hochladen …"})])],
    )
    progress.Show()
    try:
        while up.step():
            pct = int(100 * (up.offset or 0) / up.size) if up.size else 0
            progress.GetItems()["P"].Text = "Hochladen … %d %%" % pct
    finally:
        progress.Hide()
    client.mark_uploaded(pending["version_id"])
    shutil.rmtree(pending.get("temp_dir") or "", ignore_errors=True)
    state.clear_pending(timeline_id)
    url = pending.get("url") or ""
    if ask("Review hochladen", "Fertig. Review verarbeitet das Video jetzt.\n%s" % url, ["Link kopieren", "OK"]) == "Link kopieren":
        copy_to_clipboard(url)
    return True


# ---------- Start ----------

def main():
    project = resolve.GetProjectManager().GetCurrentProject()
    timeline = project.GetCurrentTimeline() if project else None
    if timeline is None:
        message("Review hochladen", "Keine Timeline geöffnet.")
        return
    state = st.State()
    try:
        client = api.Client(state.config()["base_url"], api.keychain_token())
        pending = state.pending(timeline.GetUniqueId())
        if pending and resume(client, state, timeline.GetUniqueId(), pending):
            return
        links = client.links()
    except api.ApiError as e:
        message("Review hochladen", str(e))
        return
    Uploader(project, timeline, client, state, links).run()


try:
    main()
except Exception as e:  # noqa: BLE001
    traceback.print_exc()
    try:
        message("Review hochladen", "Unerwarteter Fehler: %s\n\nDetails in Workspace → Console." % e)
    except Exception:  # noqa: BLE001
        pass
