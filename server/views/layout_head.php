<?php
/** @var string $pageTitle */
/** @var bool $adminNav Navigation des Admins, nur auf /admin nach dem Login. */
$title = isset($pageTitle) && $pageTitle !== '' ? $pageTitle : 'Video-Review';
?>
<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<!-- Hier liegen unveröffentlichte Kundenvideos. Nichts davon gehört in einen Index. -->
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<title><?= e($title) ?> · maxlamm Review</title>
<link rel="icon" href="/assets/logo.png" type="image/png">
<link rel="stylesheet" href="<?= e(asset_url('base.css')) ?>">
<link rel="stylesheet" href="<?= e(asset_url('style.css')) ?>">
</head>
<?php // Kundenseiten tragen den Footer, nur Admin und Admin-Login nicht.
$withFooter = empty($brandLink); ?>
<body<?= !empty($withFooter) ? ' class="pub"' : '' ?>>
<div class="app">
  <header class="topbar">
<?php $brandOpen = !empty($brandLink) ? '<a class="brand" href="https://tools.maxlamm.de" aria-label="maxlamm Tools">' : '<span class="brand">';
      $brandClose = !empty($brandLink) ? '</a>' : '</span>'; ?>
    <?= $brandOpen ?>
      <img class="brand__mark" src="/assets/logo.png" alt="" width="28" height="28">
      <span class="brand__name">maxlamm</span>
      <span class="brand__app">Review</span>
    <?= $brandClose ?>
<?php if (!empty($adminNav)): ?>
    <nav class="top__nav">
      <a href="#/" data-nav="home">Reviews</a>
      <a href="#/links" data-nav="links">Links</a>
      <a href="#/papierkorb" data-nav="trash">Papierkorb</a>
      <button class="linkbtn" id="logout" type="button">Abmelden</button>
    </nav>
<?php endif; ?>
  </header>
