/*
 * Ball theme — a ball made of links.
 *
 *   resting   → the ball holds still in the centre (click it to drop it)
 *   falling   → one round rigid body falls under gravity
 *   exploded  → on impact it breaks into one rigid body per link; every
 *               piece is a real polygon (curved outline pieces are circular
 *               segments) so they tumble, stack and land upside down.
 *               Pieces are clickable links and can be dragged / thrown.
 *   reforming → click empty space: pieces float back into the ball while
 *               the background eases from blue back to pink.
 *
 * Physics: Matter.js (js/ball/matter.min.js, MIT).
 */
(function () {
	'use strict';

	// ---------- hamburger menu ----------

	var closeMenu = function () {};

	(function menu() {
		var toggle = document.querySelector('.menu-toggle');
		var panel = document.getElementById('ball-menu');
		if (!toggle || !panel) return;

		function open() {
			panel.hidden = false;
			toggle.setAttribute('aria-expanded', 'true');
			toggle.setAttribute('aria-label', 'Close menu');
			requestAnimationFrame(function () { panel.classList.add('is-open'); });
			var first = panel.querySelector('a');
			if (first) first.focus({ preventScroll: true });
		}

		function close() {
			toggle.setAttribute('aria-expanded', 'false');
			toggle.setAttribute('aria-label', 'Open menu');
			panel.classList.remove('is-open');
			setTimeout(function () {
				if (toggle.getAttribute('aria-expanded') === 'false') panel.hidden = true;
			}, 260);
		}

		closeMenu = function () {
			if (toggle.getAttribute('aria-expanded') === 'true') close();
		};

		toggle.addEventListener('click', function () {
			if (toggle.getAttribute('aria-expanded') === 'true') close();
			else open();
		});
		panel.addEventListener('click', function (e) {
			if (e.target === panel || e.target.classList.contains('ball-menu__inner')) close();
		});
		document.addEventListener('keydown', function (e) {
			if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
				close();
				toggle.focus();
			}
		});
	})();

	// ---------- contact form pop-up (the "Email" links) ----------

	(function contact() {
		var dialog = document.getElementById('contact-dialog');
		if (!dialog || typeof dialog.showModal !== 'function') return; // old browser: plain mailto
		var iframe = dialog.querySelector('iframe');
		var opener = null;
		var loaded = false;

		function loadForm() {
			if (loaded) return;
			loaded = true;
			iframe.addEventListener('load', function () { dialog.classList.add('is-loaded'); });
			iframe.src = iframe.getAttribute('data-src');
			// JotForm's own helper resizes the iframe to fit the form.
			var script = document.createElement('script');
			script.src = 'https://cdn.jotfor.ms/s/umd/latest/for-form-embed-handler.js';
			script.onload = function () {
				if (window.jotformEmbedHandler) {
					window.jotformEmbedHandler("iframe[id='" + iframe.id + "']", 'https://form.jotform.com/');
				}
			};
			document.body.appendChild(script);
		}

		function open(from) {
			opener = from || document.activeElement;
			closeMenu();
			loadForm();
			dialog.showModal();
			dialog.querySelector('[data-close]').focus();
		}

		document.addEventListener('click', function (e) {
			var link = e.target.closest && e.target.closest('a[data-contact]');
			if (!link || e.defaultPrevented) return; // ball pieces cancel clicks while the ball is whole
			e.preventDefault();
			open(link);
		});

		dialog.addEventListener('click', function (e) {
			if (e.target === dialog || e.target.closest('[data-close]')) dialog.close();
		});

		dialog.addEventListener('close', function () {
			if (opener && document.contains(opener) && opener.tabIndex !== -1) opener.focus({ preventScroll: true });
			opener = null;
		});

		var copyBtn = dialog.querySelector('[data-copy]');
		if (copyBtn) {
			copyBtn.addEventListener('click', function () {
				var text = copyBtn.getAttribute('data-copy');
				var done = function () {
					copyBtn.textContent = 'Copied';
					setTimeout(function () { copyBtn.textContent = 'Copy'; }, 1800);
				};
				if (navigator.clipboard && navigator.clipboard.writeText) {
					navigator.clipboard.writeText(text).then(done, function () {});
				}
			});
		}
	})();

	var Matter = window.Matter;
	if (!Matter) return;

	var Engine = Matter.Engine;
	var Bodies = Matter.Bodies;
	var Body = Matter.Body;
	var Composite = Matter.Composite;
	var Events = Matter.Events;
	var Vertices = Matter.Vertices;
	var Constraint = Matter.Constraint;
	var Sleeping = Matter.Sleeping;

	var data = JSON.parse(document.getElementById('ball-data').textContent);
	var stage = document.getElementById('stage');
	var trigger = document.getElementById('ball-trigger');
	var rebuildBtn = document.getElementById('ball-rebuild');
	var body = document.body;
	var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

	var FONT_WEIGHT = 800;
	var FONT_FAMILY = getComputedStyle(document.documentElement).getPropertyValue('--font').trim() || 'sans-serif';
	var TRACKING = 0.01;  // em, between letters
	var LABEL_GAP = 1.1;  // em, minimum gap between labels on the outline
	var ASCENT = 0.8;     // em above the baseline (glyph box: translate(-50%, -78%))
	var DESCENT = 0.26;   // em below the baseline
	var STEP = 1000 / 60;
	var FLOOR_INSET = 4;  // px the floor sits above the bottom edge

	var state = 'resting';
	var layout = null;     // { cx, cy, R, f, outerR }
	var pieces = [];
	var ball = null;       // the falling round body
	var walls = [];
	var lastBallVel = { x: 0, y: 0 };
	var pendingExplode = false;
	var layoutStale = false;
	var drag = null;

	var engine = Engine.create({ enableSleeping: true });
	engine.gravity.y = 1;

	// ---------- text measuring ----------

	// Measured with a real span (same CSS as the rendered glyphs) so spacing
	// always matches whichever font the browser actually ended up using.
	var measurer = document.createElement('span');
	measurer.className = 'g';
	measurer.setAttribute('aria-hidden', 'true');
	measurer.style.cssText = 'position:absolute;visibility:hidden;left:-9999px;top:0;--f:100px;font-size:100px';
	var widthCache = {};

	function charWidth(ch) {
		// width of one glyph at a 100px font size
		if (widthCache[ch] === undefined) {
			if (!measurer.parentNode) stage.appendChild(measurer);
			measurer.textContent = ch === ' ' ? '\u00a0' : ch;
			widthCache[ch] = measurer.getBoundingClientRect().width;
		}
		return widthCache[ch];
	}

	function labelWidth(label, f) {
		var w = 0;
		var chars = Array.from(label);
		chars.forEach(function (ch) { w += charWidth(ch) * f / 100; });
		return w + TRACKING * f * (chars.length - 1);
	}

	// ---------- geometry ----------

	// Glyphs along an arc of radius R, starting at angle phi0 (clockwise).
	function arcPiece(link, f, R, phi0) {
		var glyphs = [];
		var s = 0;
		Array.from(link.label).forEach(function (ch) {
			var w = charWidth(ch) * f / 100;
			var phi = phi0 + (s + w / 2) / R;
			glyphs.push({ ch: ch, x: R * Math.cos(phi), y: R * Math.sin(phi), rot: phi + Math.PI / 2 });
			s += w + TRACKING * f;
		});
		s -= TRACKING * f;

		var pad = (0.12 * f) / R;
		var a = phi0 - pad;
		var b = phi0 + s / R + pad;
		var outer = R + ASCENT * f;
		var inner = R - DESCENT * f;
		var steps = Math.max(2, Math.ceil((b - a) / (Math.PI / 18)));
		var hull = [];
		for (var i = 0; i <= steps; i++) {
			var t = a + ((b - a) * i) / steps;
			hull.push({ x: outer * Math.cos(t), y: outer * Math.sin(t) });
		}
		hull.push({ x: inner * Math.cos(b), y: inner * Math.sin(b) });
		hull.push({ x: inner * Math.cos(a), y: inner * Math.sin(a) });

		return makePiece(link, glyphs, hull, f);
	}

	// Glyphs on a straight line centred at (cx, cy), tilted by `angle`.
	function linePiece(link, f, cx, cy, angle) {
		var W = labelWidth(link.label, f);
		var cos = Math.cos(angle);
		var sin = Math.sin(angle);
		var glyphs = [];
		var u = -W / 2;
		Array.from(link.label).forEach(function (ch) {
			var w = charWidth(ch) * f / 100;
			var m = u + w / 2;
			glyphs.push({ ch: ch, x: cx + cos * m, y: cy + sin * m, rot: angle });
			u += w + TRACKING * f;
		});

		var p = 0.12 * f;
		var corners = [
			[-W / 2 - p, -ASCENT * f],
			[W / 2 + p, -ASCENT * f],
			[W / 2 + p, DESCENT * f],
			[-W / 2 - p, DESCENT * f]
		];
		var hull = corners.map(function (c) {
			return { x: cx + c[0] * cos - c[1] * sin, y: cy + c[0] * sin + c[1] * cos };
		});

		return makePiece(link, glyphs, hull, f);
	}

	// Everything about a piece is stored relative to its centre of mass, so
	// the DOM element and the physics body share one origin.
	function makePiece(link, glyphs, hull, f) {
		var c = Vertices.centre(hull);
		return {
			link: link,
			f: f,
			home: { x: c.x, y: c.y },  // centre of mass, in ball coordinates
			hull: hull.map(function (v) { return { x: v.x - c.x, y: v.y - c.y }; }),
			glyphs: glyphs.map(function (g) {
				return { ch: g.ch, x: g.x - c.x, y: g.y - c.y, rot: g.rot };
			}),
			el: null,
			body: null,
			pose: { x: 0, y: 0, angle: 0 },
			tween: null
		};
	}

	function computeLayout() {
		var vw = window.innerWidth;
		var vh = window.innerHeight;
		var minDim = Math.min(vw, vh);
		var targetR = minDim * (vw < 600 ? 0.4 : 0.3);

		// Pick the font size so the outline labels close the circle exactly.
		var ring = data.ring;
		var widthAt100 = ring.reduce(function (sum, l) { return sum + labelWidth(l.label, 100); }, 0);
		var f = (2 * Math.PI * targetR) / (widthAt100 / 100 + ring.length * LABEL_GAP);
		f = Math.max(13, Math.min(46, f));
		var R = Math.max(targetR, (f * (widthAt100 / 100 + ring.length * LABEL_GAP)) / (2 * Math.PI));

		return { cx: vw / 2, cy: vh / 2, R: R, f: f, outerR: R + ASCENT * f, vw: vw, vh: vh };
	}

	function buildPieces(L) {
		var ring = data.ring;
		var spans = ring.map(function (l) { return labelWidth(l.label, L.f) / L.R; });
		var gap = (2 * Math.PI - spans.reduce(function (a, b) { return a + b; }, 0)) / ring.length;

		var list = [];
		var phi = -Math.PI / 2 - spans[0] / 2; // first label centred at the top
		ring.forEach(function (link, i) {
			list.push(arcPiece(link, L.f, L.R, phi));
			phi += spans[i] + gap;
		});

		// A couple of links rattling around inside the ball.
		var spots = [
			{ x: -0.2, y: -0.16, a: -0.14 },
			{ x: 0.17, y: 0.2, a: 0.1 },
			{ x: -0.05, y: 0.5, a: -0.06 }
		];
		(data.inner || []).forEach(function (link, i) {
			var s = spots[i % spots.length];
			list.push(linePiece(link, L.f * 0.92, s.x * L.R, s.y * L.R, s.a));
		});
		return list;
	}

	// ---------- DOM ----------

	function renderPieceElement(p) {
		var a = document.createElement('a');
		a.className = 'piece';
		a.href = p.link.href;
		if (p.link.external) {
			a.target = '_blank';
			a.rel = 'noopener';
		}
		a.setAttribute('aria-label', p.link.label);
		if (p.link.contact) a.setAttribute('data-contact', '');
		a.setAttribute('draggable', 'false');
		a.tabIndex = -1;
		a.style.setProperty('--f', p.f.toFixed(2) + 'px');

		p.glyphs.forEach(function (g) {
			var span = document.createElement('span');
			span.className = 'g';
			span.setAttribute('aria-hidden', 'true');
			span.textContent = g.ch === ' ' ? ' ' : g.ch;
			span.style.transform =
				'translate(' + g.x.toFixed(2) + 'px,' + g.y.toFixed(2) + 'px) rotate(' +
				g.rot.toFixed(4) + 'rad) translate(-50%,-78%)';
			a.appendChild(span);
		});

		a.addEventListener('pointerdown', function (e) { onPiecePointerDown(e, p); });
		a.addEventListener('click', function (e) {
			if (state !== 'exploded' || p.suppressClick) {
				e.preventDefault();
				p.suppressClick = false;
			}
		});
		p.el = a;
		stage.appendChild(a);
	}

	function build() {
		pieces.forEach(function (p) { if (p.el) p.el.remove(); });
		layout = computeLayout();
		pieces = buildPieces(layout);
		pieces.forEach(renderPieceElement);
		placeTrigger();
		buildWalls();
		layoutStale = false;
	}

	function placeTrigger() {
		var d = layout.outerR * 2;
		trigger.style.width = d + 'px';
		trigger.style.height = d + 'px';
		trigger.style.transform =
			'translate(' + (layout.cx - layout.outerR) + 'px,' + (layout.cy - layout.outerR) + 'px)';
	}

	// ---------- physics world ----------

	function buildWalls() {
		walls.forEach(function (w) { Composite.remove(engine.world, w); });
		var vw = window.innerWidth;
		var vh = window.innerHeight;
		var T = 400;
		var opts = { isStatic: true, friction: 0.8, restitution: 0.1 };
		walls = [
			Bodies.rectangle(vw / 2, vh - FLOOR_INSET + T / 2, vw + T * 2, T, opts), // floor
			Bodies.rectangle(-T / 2, vh / 2 - vh * 2, T, vh * 6, opts),        // left
			Bodies.rectangle(vw + T / 2, vh / 2 - vh * 2, T, vh * 6, opts),    // right
			Bodies.rectangle(vw / 2, -vh * 3 - T / 2, vw + T * 2, T, opts)     // far ceiling
		];
		walls[0].label = 'floor';
		Composite.add(engine.world, walls);
	}

	Events.on(engine, 'beforeUpdate', function () {
		if (ball) lastBallVel = { x: ball.velocity.x, y: ball.velocity.y };
	});

	Events.on(engine, 'collisionStart', function (e) {
		if (!ball) return;
		e.pairs.forEach(function (pair) {
			if (pair.bodyA === ball || pair.bodyB === ball) pendingExplode = true;
		});
	});

	function rand(min, max) {
		return min + Math.random() * (max - min);
	}

	function drop() {
		if (state !== 'resting') return;
		state = 'falling';
		trigger.hidden = true;
		stage.classList.remove('is-hovering');
		ball = Bodies.circle(layout.cx, layout.cy, layout.outerR, {
			restitution: 0,
			friction: 0.5,
			frictionAir: 0,
			density: 0.002
		});
		Body.setAngularVelocity(ball, rand(-0.02, 0.02));
		Composite.add(engine.world, ball);
	}

	function explode() {
		pendingExplode = false;
		var bx = ball.position.x;
		var by = ball.position.y;
		var ba = ball.angle;
		var impact = Math.min(30, Math.abs(lastBallVel.y));
		Composite.remove(engine.world, ball);
		ball = null;

		pieces.forEach(function (p) {
			var cos = Math.cos(ba);
			var sin = Math.sin(ba);
			var wx = bx + p.home.x * cos - p.home.y * sin;
			var wy = by + p.home.x * sin + p.home.y * cos;

			p.body = Bodies.fromVertices(wx, wy, [p.hull.map(function (v) { return { x: v.x, y: v.y }; })], {
				restitution: 0.28,
				friction: 0.55,
				frictionStatic: 0.8,
				frictionAir: 0.012,
				density: 0.0018,
				slop: 0.03
			});
			// fromVertices re-centres on the centre of mass, which is our origin;
			// put it exactly where the glyphs were and match the ball's spin.
			Body.setPosition(p.body, { x: wx, y: wy });
			Body.setAngle(p.body, ba);

			var dx = wx - bx;
			var dy = wy - by;
			var len = Math.hypot(dx, dy) || 1;
			var reach = Math.min(1, len / layout.R);
			var speed = (5 + impact * 0.35) * rand(0.75, 1.25) * (0.4 + 0.6 * reach);
			Body.setVelocity(p.body, {
				x: (dx / len) * speed + rand(-1.5, 1.5),
				y: (dy / len) * speed * 0.5 - rand(6, 11) - impact * 0.15
			});
			Body.setAngularVelocity(p.body, rand(-0.22, 0.22));
			Composite.add(engine.world, p.body);
		});

		state = 'exploded';
		body.style.setProperty('--bg-duration', '0.35s');
		body.classList.add('is-exploded');
		stage.classList.add('is-exploded');
		pieces.forEach(function (p) { p.el.tabIndex = 0; });
	}

	// ---------- reform ----------

	function easeInOutCubic(t) {
		return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
	}

	function reform() {
		if (state !== 'exploded') return;
		endDrag();
		state = 'reforming';
		if (layoutStale) {
			// window size changed while the pieces were on the floor
			var L = computeLayout();
			layout.cx = L.cx;
			layout.cy = L.cy;
		}

		body.style.setProperty('--bg-duration', reduceMotion ? '0.6s' : '2.8s');
		body.classList.remove('is-exploded');
		stage.classList.remove('is-exploded');

		var now = performance.now();
		// The pieces closest to the floor leave first.
		var order = pieces.slice().sort(function (a, b) { return b.pose.y - a.pose.y; });
		order.forEach(function (p, i) {
			if (p.body) {
				Composite.remove(engine.world, p.body);
				p.body = null;
			}
			p.el.tabIndex = -1;
			var turns = Math.round(p.pose.angle / (2 * Math.PI));
			p.tween = {
				start: now + (reduceMotion ? 0 : i * 80),
				duration: reduceMotion ? 300 : rand(1300, 1600),
				from: { x: p.pose.x, y: p.pose.y, angle: p.pose.angle },
				to: { x: layout.cx + p.home.x, y: layout.cy + p.home.y, angle: turns * 2 * Math.PI },
				lift: reduceMotion ? 0 : rand(40, 110)
			};
		});
	}

	function stepTweens(now) {
		var done = true;
		pieces.forEach(function (p) {
			var tw = p.tween;
			if (!tw) return;
			var t = Math.max(0, Math.min(1, (now - tw.start) / tw.duration));
			var e = easeInOutCubic(t);
			p.pose.x = tw.from.x + (tw.to.x - tw.from.x) * e;
			p.pose.y = tw.from.y + (tw.to.y - tw.from.y) * e - Math.sin(Math.PI * e) * tw.lift;
			p.pose.angle = tw.from.angle + (tw.to.angle - tw.from.angle) * e;
			if (t < 1) done = false;
		});
		if (done) {
			pieces.forEach(function (p) { p.tween = null; });
			state = 'resting';
			trigger.hidden = false;
			if (layoutStale) build();
			placeTrigger();
		}
	}

	// ---------- dragging pieces around ----------

	function onPiecePointerDown(e, p) {
		if (state !== 'exploded' || !p.body || e.button > 0) return;
		e.preventDefault();
		drag = {
			piece: p,
			pointerId: e.pointerId,
			startX: e.clientX,
			startY: e.clientY,
			moved: false,
			constraint: null
		};
		p.el.setPointerCapture(e.pointerId);
	}

	window.addEventListener('pointermove', function (e) {
		if (!drag || e.pointerId !== drag.pointerId) return;
		var p = drag.piece;
		if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 6) {
			drag.moved = true;
			Sleeping.set(p.body, false);
			drag.constraint = Constraint.create({
				pointA: { x: e.clientX, y: e.clientY },
				bodyB: p.body,
				pointB: { x: drag.startX - p.body.position.x, y: drag.startY - p.body.position.y },
				length: 0,
				stiffness: 0.12,
				damping: 0.08
			});
			Composite.add(engine.world, drag.constraint);
			p.el.classList.add('is-dragging');
		}
		if (drag.constraint) {
			drag.constraint.pointA.x = e.clientX;
			drag.constraint.pointA.y = e.clientY;
			Sleeping.set(p.body, false);
		}
	});

	function endDrag(e) {
		if (!drag || (e && e.pointerId !== drag.pointerId)) return;
		if (drag.constraint) Composite.remove(engine.world, drag.constraint);
		if (drag.moved) drag.piece.suppressClick = true;
		drag.piece.el.classList.remove('is-dragging');
		drag = null;
	}

	window.addEventListener('pointerup', endDrag);
	window.addEventListener('pointercancel', endDrag);

	// ---------- input ----------

	trigger.addEventListener('click', drop);
	trigger.addEventListener('pointerenter', function () { stage.classList.add('is-hovering'); });
	trigger.addEventListener('pointerleave', function () { stage.classList.remove('is-hovering'); });

	stage.addEventListener('click', function (e) {
		if (e.target === stage) reform();
	});
	rebuildBtn.addEventListener('click', function () {
		reform();
		trigger.focus({ preventScroll: true });
	});

	var resizeTimer;
	window.addEventListener('resize', function () {
		clearTimeout(resizeTimer);
		resizeTimer = setTimeout(function () {
			if (state === 'resting') {
				build();
				return;
			}
			layoutStale = true;
			buildWalls();
			var vw = window.innerWidth;
			var vh = window.innerHeight;
			pieces.forEach(function (p) {
				if (!p.body) return;
				var x = Math.max(40, Math.min(vw - 40, p.body.position.x));
				var y = Math.min(vh - 40, p.body.position.y);
				if (x !== p.body.position.x || y !== p.body.position.y) {
					Body.setPosition(p.body, { x: x, y: y });
					Sleeping.set(p.body, false);
				}
			});
		}, 150);
	});

	// ---------- loop ----------

	function updatePoses() {
		if (state === 'resting' || state === 'falling') {
			var bx = ball ? ball.position.x : layout.cx;
			var by = ball ? ball.position.y : layout.cy;
			var ba = ball ? ball.angle : 0;
			var cos = Math.cos(ba);
			var sin = Math.sin(ba);
			pieces.forEach(function (p) {
				p.pose.x = bx + p.home.x * cos - p.home.y * sin;
				p.pose.y = by + p.home.x * sin + p.home.y * cos;
				p.pose.angle = ba;
			});
		} else if (state === 'exploded') {
			pieces.forEach(function (p) {
				p.pose.x = p.body.position.x;
				p.pose.y = p.body.position.y;
				p.pose.angle = p.body.angle;
			});
		}
	}

	function draw() {
		pieces.forEach(function (p) {
			p.el.style.transform =
				'translate3d(' + p.pose.x.toFixed(2) + 'px,' + p.pose.y.toFixed(2) + 'px,0) rotate(' +
				p.pose.angle.toFixed(4) + 'rad)';
		});
	}

	var last = performance.now();
	var acc = 0;

	function frame(now) {
		acc += Math.min(now - last, 100);
		last = now;
		var simulating = state === 'falling' || state === 'exploded';
		while (acc >= STEP) {
			if (simulating) {
				Engine.update(engine, STEP);
				if (pendingExplode) explode();
			}
			acc -= STEP;
		}
		if (state === 'reforming') stepTweens(now);
		updatePoses();
		draw();
		requestAnimationFrame(frame);
	}

	// ---------- start ----------

	function start() {
		widthCache = {};
		build();
		updatePoses();
		draw();
		stage.classList.add('is-ready');
		requestAnimationFrame(function (t) {
			last = t;
			frame(t);
		});
	}

	var fontReady = document.fonts && document.fonts.load
		? document.fonts.load(FONT_WEIGHT + ' 32px ' + FONT_FAMILY)
		: Promise.resolve();
	Promise.race([fontReady, new Promise(function (r) { setTimeout(r, 1500); })]).then(start, start);

	// If the web font shows up after we gave up waiting, re-measure.
	if (document.fonts) {
		document.fonts.addEventListener('loadingdone', function () {
			if (!layout) return;
			widthCache = {};
			if (state === 'resting') build();
			else layoutStale = true;
		});
	}
})();
