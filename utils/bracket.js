"use strict";

/****************************
 *
 * Playoff bracket: shared code
 * Used by the nba, b.league, mec and unrivaled pages. Load it after dashboard.js and standings.js and
 * before the page's own playoffs.js (and before live.js, so the bracket is drawn before the live dots
 * go on it). Provides the global `Bracket`:
 *
 *   Bracket.setup(config)   adds a "playoffs" checkbox to the title line that swaps the tables for a
 *                           bracket, and opens the bracket by default once the regular season is over
 *   Bracket.parts           the pieces a page with its own layout (the nba) draws with
 *
 * A page describes its playoffs in its own scripts/playoffs.js. Two ways to do it:
 *
 *   A plain tree (mec, unrivaled, b.league):
 *     tree      nested pairs of seeds, the whole bracket from the first round to the final. A number is a
 *               seed; a pair is a game; a pair inside a pair is that game's winner. Seeds that skip the
 *               first round (byes) simply sit higher up: [1, [8, 9]] is seed 1 against the 8/9 winner.
 *               Keep it balanced, with every game in a round at the same depth.
 *     rounds    [{ label, wins }] first round to final; wins is how many it takes to win (1 = one game)
 *     teams     (detail) => Map of seed -> { id, abbr, logo, tier, attrs }; leave it out when the page has one
 *               table whose rows carry their seed and berth (mec, unrivaled)
 *   Anything else (nba):
 *     render    (detail) => the bracket's HTML
 *
 *   both:
 *     games       how many games each team plays: the regular season is over once every row has played them
 *     seasonOver  (detail) => boolean or Promise, for a page with a better answer than that (the nba)
 *     loadResults (detail) => Promise of results, or null (optional; see below)
 *     ready       (detail) => boolean, when the standings aren't enough to draw from (optional)
 *
 * detail is what the page's standings.js sends with "standings:rendered": { groups, teamOf }.
 *
 * A team is { id, abbr, logo, tier, attrs }. id is the table's data-team; attrs are any other data-*
 * hooks the table row carries (so live.js's dots work on the bracket too); tier is the berth class
 * ("direct", "playoff", "wildcard") and picks the slot's color.
 *
 * The regular season being over opens the bracket by default and starts reading results.
 *
 * Results are a list of records, one per series (a play-in game is a one-game series):
 *
 *   { stage: "playin" | "playoffs", a: teamId, b: teamId, aw: winsForA, bw: winsForB }
 *
 * The bracket works out who plays whom from those. A page's loadResults() fills them in from its feed
 * (Bracket.result(a, aScore, b, bScore) makes the record for a finished one-game series);
 * window.Playoffs.setResults(list) does it by hand, to preview the finished states before the postseason.
 *
 * The champion's seed is replaced by #trophy. The bracket redraws when results change, so a script that
 * reacts to a click on it (the confetti easter egg) should listen on document and match "#trophy".
 * Draws "bracket:rendered" on the document after every redraw; live.js listens for it.
 *
 ****************************/
const Bracket = (() => {
	const { esc } = Dashboard;

	const DEFAULT_WINS = { playin: 1, playoffs: 4 };
	const TROPHY = "\u{1F3C6}"; // placeholder: swap for an <img> of the Larry O'Brien trophy
	const RESULTS_REFRESH_MS = 60000;

	let lookup = new Map(); // results fed in so far, by series
	let redraw = () => {};

	// A series' key: the ids in a fixed order, so it's found whichever team is asked about first.
	const keyOf = (stage, a, b) => `${stage}|${[String(a), String(b)].sort()}`;

	/****************************
	 * Series
	 ****************************/
	// One series between two known teams: wins for each, and who has won it, if anyone.
	// (Anything without an id is a placeholder, so there is no series yet.)
	function game(stage, x, y, need = DEFAULT_WINS[stage]) {
		if (!x?.id || !y?.id) return null;
		const record = lookup.get(keyOf(stage, x.id, y.id));
		const winsOf = (t) => (!record ? 0 : String(record.a) === String(t.id) ? record.aw : record.bw);
		const xw = winsOf(x);
		const yw = winsOf(y);
		const winner = xw >= need ? x : yw >= need ? y : null;
		return { x, y, xw, yw, played: Boolean(record), winner, loser: winner && (winner === x ? y : x) };
	}

	// A slot nobody holds yet, in place of a team.
	const holder = (label, seed, tier) => ({ label, seed, tier });

	/****************************
	 * Pieces
	 ****************************/
	// One team in a game. A team that has lost is crossed out and grayed like an eliminated row in the
	// tables, unless keepAlive (the nba play-in's 7/8 loser still has a game left): that team keeps its
	// color and just shows its loss.
	function slot(team, g, { tier = team.tier || "direct", keepAlive = false, seedText = team.seed, trophy = false } = {}) {
		let score = "";
		let out = false;
		if (g?.played) {
			const [mine, theirs] = g.x === team ? [g.xw, g.yw] : [g.yw, g.xw];
			const lost = g.loser === team;
			const tone = g.winner === team ? "win" : lost ? (keepAlive ? "loss" : "dim") : "";
			out = lost && !keepAlive;
			score = `<span class="score ${tone}">${mine}-${theirs}</span>`;
		}

		const seed = trophy
			? `<span class="seed trophy" id="trophy" role="img" aria-label="champion">${TROPHY}</span>`
			: `<span class="seed">${esc(seedText)}</span>`;

		// data-team (and the page's other hooks) are what live.js uses for the pulsing dot, same as in the tables.
		const attrs = Object.entries(team.attrs ?? {}).map(([name, value]) => ` ${name}="${esc(value)}"`).join("");
		return `<div class="slot ${tier}${out ? " out" : ""}">${seed}<div class="team" data-team="${esc(team.id)}"${attrs}>${team.logo ? `<img src="${esc(team.logo)}" alt="" loading="lazy">` : ""}<span class="abbr">${esc(team.abbr)}</span></div>${score}</div>`;
	}

	const placeholder = ({ label, seed, tier = "" }) =>
		`<div class="slot ${tier}"><span class="seed">${seed ? esc(seed) : ""}</span><span class="label">${esc(label)}</span></div>`;

	// A team's slot, or the placeholder standing in for it
	const entry = (item, g, opts) => ("label" in item ? placeholder(item) : slot(item, g, opts));

	const tieHtml = (...slots) => `<div class="tie">${slots.join("")}</div>`;
	const matchHtml = (m) => tieHtml(entry(m.x, m.g), entry(m.y, m.g));
	const pairHtml = (a, b) => `<div class="pair">${matchHtml(a)}${matchHtml(b)}</div>`; // two games that feed the same one

	/****************************
	 * Tree
	 * The bracket as nested games, drawn from the final back: each game has its feeders to its left, and
	 * sits level with them. Rounds line up in columns because a game's column is its depth in the tree.
	 ****************************/
	function drawTree({ tree, rounds, teams }) {
		const last = rounds.length - 1;
		const seeded = new Map([...teams].map(([seed, team]) => [seed, { ...team, seed }]));
		const isGame = (item) => "x" in item;

		// A seed is a team (or a placeholder when the standings don't have one yet); a pair is a game
		// between what comes out of its two halves.
		const build = (spec, depth) => {
			if (typeof spec === "number") return seeded.get(spec) ?? holder("tbd", spec);
			const kids = spec.map((child) => build(child, depth + 1));
			const seeds = spec.filter((child) => typeof child === "number").sort((a, b) => a - b);
			const [x, y] = kids.map((kid) => (isGame(kid) ? kid.g?.winner ?? holder(kid.label) : kid));
			return {
				x, y, depth,
				kids: kids.filter(isGame),
				label: seeds.length === 2 ? `${seeds.join("/")} winner` : "winner", // what an empty slot says
				g: game("playoffs", x, y, rounds[last - depth].wins)
			};
		};

		const render = (n) => {
			const side = (item) => entry(item, n.g, { trophy: n.depth === 0 && n.g?.winner === item });
			const feeders = n.kids.length ? `<div class="feeders">${n.kids.map((kid) => `<div class="branch">${render(kid)}</div>`).join("")}</div>` : "";
			return `<div class="node">${feeders}<div class="game">${tieHtml(side(n.x), side(n.y))}</div></div>`;
		};

		return `<div class="conf bracket tree-wrap" style="--rounds:${rounds.length}">
			<div class="tree-labels">${rounds.map((r) => `<h6>${esc(r.label)}</h6>`).join("")}</div>
			<div class="tree">${render(build(tree, 0))}</div>
		</div>`;
	}

	const depthOf = (spec) => (typeof spec === "number" ? 0 : 1 + Math.max(...spec.map(depthOf)));
	const seedsIn = (spec) => (typeof spec === "number" ? [spec] : spec.flatMap(seedsIn));

	/****************************
	 * Setup
	 ****************************/
	// The table's own seeds and berths, for a page with one table.
	const singleTable = ({ groups, teamOf }) => new Map(groups[0].rows.map((row) => [row.seed, { ...teamOf(row), tier: row.berth }]));

	// Every team has played its schedule. Rows carry wins and losses (w and l for the mec's conference record).
	const scheduleDone = (games) => ({ groups }) => {
		const played = groups.flatMap((g) => g.rows).map((row) => Number(row.wins ?? row.w) + Number(row.losses ?? row.l));
		const over = played.every((n) => n >= games);
		if (!over) console.info(`[bracket] games played by each team: ${played.join(", ")} (the regular season is over at ${games})`);
		return over;
	};

	function setup(config) {
		const { tree, rounds, render, games, loadResults } = config;
		if (tree && depthOf(tree) !== rounds.length) {
			console.error(`[bracket] the tree is ${depthOf(tree)} rounds deep but ${rounds.length} are named`);
			return;
		}
		const teams = config.teams ?? singleTable;
		const needed = tree ? Math.max(...seedsIn(tree)) : 0;
		const ready = config.ready ?? ((d) => !tree || teams(d).size >= needed);
		const isOver = config.seasonOver ?? (games && scheduleDone(games));

		let detail;
		let bracket;
		let tables;
		let box;
		let seasonOver = Promise.resolve(false);
		let touched = false;   // the visitor has used the checkbox, so leave it alone
		let defaulted = false; // the bracket has been opened for them once
		let said = false;      // the "not yet" note is for the console, once

		const draw = () => {
			bracket.innerHTML = tree ? drawTree({ tree, rounds, teams: teams(detail) }) : render(detail);
			document.dispatchEvent(new CustomEvent("bracket:rendered"));
		};

		async function refresh() {
			if (document.hidden || !box.checked || !loadResults || document.getElementById("trophy")) return; // a champion: nothing left to read
			if (!(await seasonOver)) {
				if (!said) console.info("[bracket] the regular season isn't over yet, so no results are read");
				said = true;
				return;
			}
			const list = await loadResults(detail);
			if (list) setResults(list);
		}

		function show(on) {
			box.checked = on;
			tables.hidden = on;
			bracket.hidden = !on;
			document.querySelector(".dashboard").classList.toggle("show-bracket", on);
			if (on) refresh();
		}

		// The container and the checkbox on the title line (autocomplete off so a reload can't restore it checked)
		function build() {
			const header = document.querySelector(".dashboard > header");
			tables = document.getElementById("conferences");
			if (!header || !tables) return false;

			bracket = document.createElement("div");
			bracket.id = "bracket";
			bracket.hidden = true;
			tables.after(bracket);

			const toggle = document.createElement("label");
			toggle.className = "toggle";
			toggle.innerHTML = '<input type="checkbox" autocomplete="off" aria-controls="bracket"><span>playoffs</span>';
			box = toggle.firstElementChild;
			box.addEventListener("change", () => {
				touched = true;
				show(box.checked);
			});
			header.classList.add("has-toggle");
			header.append(toggle);

			if (loadResults) setInterval(refresh, RESULTS_REFRESH_MS);
			return true;
		}

		// The standings can redraw (new results, another view): the bracket follows them.
		document.addEventListener("standings:rendered", (e) => {
			if (!e.detail?.groups || !ready(e.detail)) return;
			detail = e.detail;
			if (!bracket && !build()) return;
			redraw = draw;
			draw();

			if (!isOver) return;
			seasonOver = Promise.resolve(isOver(detail));
			seasonOver.then((over) => {
				if (!over || touched || defaulted) return;
				defaulted = true; // once the regular season is over the bracket is the default view
				show(true);
			});
		});
	}

	let drawn = "";
	function setResults(list) {
		const records = Array.isArray(list) ? list : [];
		const signature = JSON.stringify(records);
		if (signature === drawn) return; // nothing new: leave the bracket (and any open live card) alone
		drawn = signature;
		lookup = new Map(records.map((r) => [keyOf(r.stage, r.a, r.b), r]));
		redraw();
	}
	window.Playoffs = { setResults };

	// The record for a finished one-game series
	const result = (a, aScore, b, bScore) => ({ stage: "playoffs", a, b, aw: aScore > bScore ? 1 : 0, bw: bScore > aScore ? 1 : 0 });

	return { setup, result, parts: { keyOf, game, holder, slot, placeholder, entry, tieHtml, matchHtml, pairHtml } };
})();