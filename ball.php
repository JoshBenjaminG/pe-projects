<?php
/**
 * Ball theme (experimental).
 *
 * A single ball made of links. Click it: it drops, hits the floor and
 * explodes into clickable pieces (real rigid-body physics via Matter.js).
 * Click empty space to pull the pieces back into a ball.
 *
 * Case studies come from data/projects.json, using the same rules as
 * templates/modules/project-card.php, so this page stays in sync with the
 * main site.
 */

include('functions.php');

$projects = getData('data/projects.json');

$caseStudies = [];
if (is_array($projects)) {
	foreach ($projects as $project) {
		if (empty($project['hasCaseStudy']) || $project['slug'] === 'hide') {
			continue;
		}

		$isVideo = !empty($project['youtube']) && !empty($project['youtubeurl']);

		$caseStudies[] = [
			'label'    => $project['heading'],
			'href'     => $isVideo
				? $project['youtubeurl']
				: 'index.php?page=detail&project=' . rawurlencode($project['slug']),
			'external' => true,
		];
	}
}

$github  = ['label' => 'GitHub',  'href' => 'https://github.com/JoshBenjaminG',        'external' => true];
$codepen = ['label' => 'CodePen', 'href' => 'https://codepen.io/JoshuaEg/pens/public', 'external' => true];
$email   = ['label' => 'Email',   'href' => 'mailto:joshuaegage@gmail.com',            'external' => false, 'contact' => true];

// Existing JotForm "General Inquiry Contact Form" (also used by templates/modules/contact-me.php).
$contactFormUrl = 'https://form.jotform.com/251316628919161';

// Links that form the outline of the ball, and the few that sit inside it.
$ballData = [
	'ring'  => array_merge($caseStudies, [$github]),
	'inner' => [$codepen, $email],
];

function linkAttrs($link) {
	$attrs = 'href="' . htmlspecialchars($link['href'], ENT_QUOTES) . '"';
	if ($link['external']) {
		$attrs .= ' target="_blank" rel="noopener"';
	}
	if (!empty($link['contact'])) {
		$attrs .= ' data-contact';
	}
	return $attrs;
}

function asset($path) {
	return $path . '?v=' . substr(md5_file(__DIR__ . '/' . $path), 0, 8);
}
?>
<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
	<title>Joshua G</title>
	<meta name="description" content="Joshua Gage — case studies, GitHub, CodePen and email.">
	<meta name="robots" content="noindex">
	<meta name="theme-color" content="#eeb3c1">
	<link rel="icon" href="/images/favicon3.ico" type="image/x-icon">

	<link rel="preconnect" href="https://fonts.googleapis.com">
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
	<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@500;800&display=swap" rel="stylesheet">

	<link rel="stylesheet" href="<?= asset('css/ball.css') ?>">
</head>
<body class="ball-theme">

	<button class="menu-toggle" type="button" aria-expanded="false" aria-controls="ball-menu" aria-label="Open menu">
		<span></span><span></span><span></span>
	</button>

	<nav id="ball-menu" class="ball-menu" aria-label="All links" hidden>
		<div class="ball-menu__inner">
			<p class="ball-menu__heading">Case studies</p>
			<ul>
				<?php foreach ($caseStudies as $link) { ?>
					<li><a <?= linkAttrs($link) ?>><?= htmlspecialchars($link['label']) ?></a></li>
				<?php } ?>
			</ul>

			<p class="ball-menu__heading">Elsewhere</p>
			<ul>
				<?php foreach ([$github, $codepen, $email] as $link) { ?>
					<li><a <?= linkAttrs($link) ?>><?= htmlspecialchars($link['label']) ?></a></li>
				<?php } ?>
			</ul>

			<a class="ball-menu__back" href="index.php">&larr; Back to the main site</a>
		</div>
	</nav>

	<main id="stage" class="stage">
		<h1 class="visually-hidden">Joshua Gage</h1>
		<button id="ball-trigger" class="ball-trigger" type="button" aria-label="Drop the ball"></button>
		<button id="ball-rebuild" class="ball-rebuild" type="button">Rebuild the ball</button>
		<!-- pieces are created by js/ball/ball.js -->
	</main>

	<dialog id="contact-dialog" class="contact-dialog" aria-labelledby="contact-title">
		<div class="contact-dialog__panel">
			<header class="contact-dialog__header">
				<h2 id="contact-title">Let&rsquo;s talk</h2>
				<button type="button" class="contact-dialog__close" data-close aria-label="Close contact form">&times;</button>
			</header>

			<div class="contact-dialog__frame">
				<p class="contact-dialog__loading">Loading form&hellip;</p>
				<iframe
					id="JotFormIFrame-251316628919161"
					title="Contact form"
					data-src="<?= htmlspecialchars($contactFormUrl) ?>"
					allowtransparency="true"
					scrolling="no"></iframe>
			</div>

			<p class="contact-dialog__alt">
				Prefer email? <a href="mailto:joshuaegage@gmail.com">joshuaegage@gmail.com</a>
				<button type="button" class="contact-dialog__copy" data-copy="joshuaegage@gmail.com">Copy</button>
			</p>
		</div>
	</dialog>

	<noscript>
		<style>.menu-toggle { display: none; } .ball-menu { display: block !important; }</style>
	</noscript>

	<script type="application/json" id="ball-data"><?= json_encode($ballData, JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_SLASHES) ?></script>
	<script src="<?= asset('js/ball/matter.min.js') ?>"></script>
	<script src="<?= asset('js/ball/ball.js') ?>"></script>
</body>
</html>
