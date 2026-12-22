#!/usr/bin/env python3
"""Review Marker holen: Erledigt-Status senden, dann Kommentare als Marker auf die aktuelle Timeline setzen.

Läuft in Resolve Studio über Workspace → Scripts → Utility. Das Skript löscht
nur Marker, deren customData mit „review:“ anfängt. Eigene Marker bleiben stehen.
Ein grün gefärbter Review-Marker setzt seine Kommentare in Review auf erledigt.
Spec: docs/specs/2026-12-10-resolve-anbindung-design.md
"""

import os
import sys
import traceback

LIB = os.path.expanduser("~/Library/Application Support/review-resolve/lib")
if LIB not in sys.path:
    sys.path.insert(0, LIB)

import review_api as api  # noqa: E402
import review_core as core  # noqa: E402
import review_state as st  # noqa: E402


def get_app(name, *globals_names):
    for g in globals_names:
        if globals().get(g) is not None:
            return globals()[g]
    return bmd.scriptapp(name)  # noqa: F821  (bmd gibt es nur in Resolve)


resolve = get_app("Resolve", "resolve")
fusion = get_app("Fusion", "fusion", "fu")
ui = fusion.UIManager
disp = bmd.UIDispatcher(ui)  # noqa: F821


def message(text):
    win = disp.AddWindow(
        {"ID": "ReviewMsg", "WindowTitle": "Review Marker holen", "Geometry": [300, 300, 460, 160]},
        [ui.VGroup({"Spacing": 10}, [
            ui.Label({"Text": text, "WordWrap": True}),
            ui.HGroup({"Weight": 0}, [ui.HGap(), ui.Button({"ID": "Ok", "Text": "OK"})]),
        ])],
    )
    win.On.Ok.Clicked = lambda ev: disp.ExitLoop()
    win.On.ReviewMsg.Close = lambda ev: disp.ExitLoop()
    win.Show()
    disp.RunLoop()
    win.Hide()


class Picker:
    def __init__(self, timeline, client, state, links):
        self.timeline = timeline
        self.client = client
        self.links = links
        self.videos = core.video_choices(links)
        self.versions = []
        self.changes = self.read_changes()
        link = state.timeline_video(timeline.GetUniqueId())
        self.win = disp.AddWindow(
            {"ID": "ReviewMarker", "WindowTitle": "Review Marker holen", "Geometry": [250, 200, 560, 380]},
            [ui.VGroup({"Spacing": 8}, [
                ui.Label({"Text": "Timeline: " + timeline.GetName(), "Weight": 0}),
                ui.HGroup({"Weight": 0}, [ui.Label({"Text": "Video", "Weight": 0.3}), ui.ComboBox({"ID": "Video", "Weight": 0.7})]),
                ui.HGroup({"Weight": 0}, [ui.Label({"Text": "Version", "Weight": 0.3}), ui.ComboBox({"ID": "Version", "Weight": 0.7})]),
                ui.Label({"ID": "Status", "Text": "", "WordWrap": True, "Alignment": {"AlignTop": True}}),
                ui.HGroup({"Weight": 0}, [
                    ui.HGap(),
                    ui.Button({"ID": "Close", "Text": "Schließen"}),
                    ui.Button({"ID": "Go", "Text": "Abgleichen"}),
                ]),
            ])],
        )
        it = self.items = self.win.GetItems()
        it["Video"].AddItems([label for label, _ in self.videos])
        if link:
            for i, (_, vid) in enumerate(self.videos):
                if vid == link["video_id"]:
                    it["Video"].CurrentIndex = i
        self.win.On.Video.CurrentIndexChanged = lambda ev: self.load_versions()
        self.win.On.Go.Clicked = self.on_go
        self.win.On.Close.Clicked = lambda ev: disp.ExitLoop()
        self.win.On.ReviewMarker.Close = lambda ev: disp.ExitLoop()
        self.load_versions()

    def read_changes(self):
        return core.status_changes(self.timeline.GetMarkers() or {})

    def load_versions(self):
        it = self.items
        it["Version"].Clear()
        self.versions = []
        i = it["Video"].CurrentIndex
        if not (0 <= i < len(self.videos)):
            it["Go"].Enabled = False
            return
        try:
            data = self.client.video(self.videos[i][1])
        except api.ApiError as e:
            it["Status"].Text = str(e)
            it["Go"].Enabled = False
            return
        self.versions = sorted(data.get("versions", []), key=lambda v: v["number"], reverse=True)
        it["Version"].AddItems(["v%d (%d Kommentare)" % (v["number"], v.get("comment_count", 0)) for v in self.versions])
        it["Go"].Enabled = bool(self.versions)
        it["Status"].Text = core.changes_text(self.changes) if self.versions else "Das Video hat keine Version."

    def on_go(self, ev):
        i = self.items["Version"].CurrentIndex
        if not (0 <= i < len(self.versions)):
            return
        try:
            changes = self.read_changes()
            if changes != self.changes:
                # Seit der Vorschau umgefärbt: erst zeigen, was gesendet wird.
                self.changes = changes
                self.items["Status"].Text = "Die Marker haben sich geändert. Bitte noch einmal klicken.\n" + core.changes_text(changes)
                return
            self.items["Status"].Text = core.sync_timeline(self.timeline, self.client, self.versions[i]["id"], changes)
            self.changes = self.read_changes()
        except (api.ApiError, core.TimecodeError) as e:
            self.items["Status"].Text = str(e)
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            self.items["Status"].Text = "Fehler: %s (Details in Workspace → Console)" % e

    def run(self):
        self.win.Show()
        disp.RunLoop()
        self.win.Hide()


def main():
    project = resolve.GetProjectManager().GetCurrentProject()
    timeline = project.GetCurrentTimeline() if project else None
    if timeline is None:
        message("Keine Timeline geöffnet.")
        return
    state = st.State()
    try:
        client = api.Client(state.config()["base_url"], api.keychain_token())
        links = client.links()
    except api.ApiError as e:
        message(str(e))
        return
    if not links.get("videos"):
        message("In Review gibt es noch kein Video.")
        return
    Picker(timeline, client, state, links).run()


try:
    main()
except Exception as e:  # noqa: BLE001
    traceback.print_exc()
    try:
        message("Unerwarteter Fehler: %s\n\nDetails in Workspace → Console." % e)
    except Exception:  # noqa: BLE001
        pass
