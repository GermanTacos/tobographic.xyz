"use strict";

/****************************
 *
 * Playoff bracket
 * An optional view for the standings page: a "playoffs" checkbox on the title line swaps the tables for a
 * bracket, and once the regular season is over the bracket opens by default. Until games are played it is
 * an "if the playoffs started today" bracket built from the seeds the tables show; as results arrive it
 * fills in series scores, eliminations, the play-in outcome, the finals and the champion. Needs
 * dashboard.js and standings.js (it waits for "standings:rendered" and reads the rows from the event).
 * Remove this file's <script> tag and the standings page works exactly as before.
 *
 * Seeding follows the NBA format: seeds 1-6 are in, 7-10 play in. The 7v8 winner takes the 7 seed, the
 * 9v10 loser is out, and the 7v8 loser plays the 9v10 winner for the 8 seed. First round is 1v8, 4v5,
 * 3v6, 2v7, with 1/8 meeting 4/5 and 3/6 meeting 2/7.
 *
 * Results are a list of records, one per series (a play-in game is a one-game series):
 *
 *   { stage: "playin" | "playoffs", a: teamId, b: teamId, aw: winsForA, bw: winsForB }
 *
 * The bracket works out who plays whom from those. loadResults() fills them in from ESPN;
 * Playoffs.setResults(list) does it by hand, to preview the finished states before the postseason.
 *
 * The champion's seed is replaced by #trophy. The bracket redraws when results change, so a script that
 * reacts to a click on it (the confetti easter egg) should listen on document and match "#trophy".
 *
 ****************************/
(() => {
	const { esc, getJSON } = Dashboard;

	const WINS_NEEDED = { playin: 1, playoffs: 4 };
	const TROPHY = "\u{1F3C6}"; // placeholder: swap for an <img> of the Larry O'Brien trophy
	const DAY_MS = 24 * 60 * 60 * 1000;
	const RESULTS_REFRESH_MS = 60000;
	const SCOREBOARD_URLS = [
		"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
		"https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
	];

	let groups;                   // [west, east] standings rows
	let lookup = new Map();       // results fed in so far, by series
	let bracket;                  // the #bracket container
	let box;                      // the checkbox
	let seasonOver = Promise.resolve(false);
	let touched = false;          // the visitor has used the checkbox, so leave it alone

	// A series' key: the ids in a fixed order, so it's found whichever team is asked about first.
	const keyOf = (stage, a, b) => `${stage}|${[String(a), String(b)].sort()}`;

	document.addEventListener("standings:rendered", (e) => init(e.detail?.groups ?? []), { once: true });

	/****************************
	 * Season and results
	 * Both come from ESPN's scoreboard, written against how that feed looks in other seasons: if the
	 * numbers don't show up in a live postseason, these two functions are the places to adjust.
	 ****************************/
	// leagues[0].season.type says which part of the season it is (1 preseason, 2 regular season,
	// 3 postseason, 4 offseason, 5 play-in), and during the regular season leagues[0].calendar lists every
	// game day (each starting at midnight Pacific), so its last entry is the last regular-season day.
	async function regularSeasonOver() {
		const board = await getJSON(SCOREBOARD_URLS);
		const league = board?.leagues?.[0];
		const type = Number(league?.season?.type?.type ?? board?.season?.type);
		if (!Number.isFinite(type) || type < 2) return false; // unknown, or the preseason
		if (type > 2) return true;

		const days = (league.calendar ?? []).filter((d) => typeof d === "string");
		const last = Date.parse(days[days.length - 1]);
		return Number.isFinite(last) && Date.now() >= last + DAY_MS;
	}

	// Playoff games carry a "series" (each team's wins so far); play-in games are single games.
	async function loadResults() {
		if (!(await seasonOver)) return null;
		const now = new Date();
		const year = now.getFullYear() + (now.getMonth() >= 9 ? 1 : 0); // October on counts toward next April
		const board = await getJSON(SCOREBOARD_URLS.map((url) => `${url}?dates=${year}0410-${year}0630&limit=300`));
		return board ? parseEvents(board.events ?? []) : null;
	}

	function parseEvents(events) {
		const found = new Map(); // keeps the newest count for each series
		for (const event of events) {
			const comp = event.competitions?.[0];
			const teams = comp?.competitors ?? [];
			if (teams.length !== 2) continue;

			const [a, b] = teams.map((t) => String(t.team?.id ?? t.id));
			const label = [event.name, event.shortName, event.season?.slug, comp.type?.text, ...(comp.notes ?? []).map((n) => n.headline)].join(" ");
			let record;
			if (/play-?in/i.test(label)) {
				if (!event.status?.type?.completed) continue;
				const aWon = Boolean(teams[0].winner);
				record = { stage: "playin", a, b, aw: aWon ? 1 : 0, bw: aWon ? 0 : 1 };
			} else if (comp.series?.competitors?.length === 2) {
				const wins = (id) => Number(comp.series.competitors.find((c) => String(c.id) === id)?.wins) || 0;
				record = { stage: "playoffs", a, b, aw: wins(a), bw: wins(b) };
			} else continue;

			const key = keyOf(record.stage, a, b);
			const old = found.get(key);
			if (!old || old.aw + old.bw <= record.aw + record.bw) found.set(key, record);
		}
		return [...found.values()];
	}

	async function refreshResults() {
		if (document.hidden || !box.checked) return;
		const list = await loadResults();
		if (list) setResults(list);
	}

	function setResults(list) {
		lookup = new Map((Array.isArray(list) ? list : []).map((r) => [keyOf(r.stage, r.a, r.b), r]));
		render();
	}

	/****************************
	 * Bracket logic
	 ****************************/
	// seed -> team. Uses the same fallback as the tables: a missing playoffSeed means list position.
	const seedTeams = (group) => new Map(group.rows.map((row, i) => {
		const seed = row.seed ?? i + 1;
		return [seed, { ...row, seed }];
	}));

	// One series between two known teams: wins for each, and who has won it, if anyone.
	// (Anything without an id is a placeholder, so there is no series yet.)
	function game(stage, x, y) {
		if (!x?.id || !y?.id) return null;
		const record = lookup.get(keyOf(stage, x.id, y.id));
		const winsOf = (t) => (!record ? 0 : String(record.a) === String(t.id) ? record.aw : record.bw);
		const xw = winsOf(x);
		const yw = winsOf(y);
		const need = WINS_NEEDED[stage];
		const winner = xw >= need ? x : yw >= need ? y : null;
		return { x, y, xw, yw, played: Boolean(record), winner, loser: winner && (winner === x ? y : x) };
	}

	// A slot nobody holds yet, in place of a team.
	const holder = (label, seed, tier) => ({ label, seed, tier });

	function resolve(group) {
		const t = seedTeams(group);

		// Play-in: whoever wins the 7v8 game takes the 7 seed, whoever wins the other takes the 8
		const g78 = game("playin", t.get(7), t.get(8));
		const g910 = game("playin", t.get(9), t.get(10));
		const g8 = game("playin", g78?.loser, g910?.winner);
		const seven = g78?.winner && { ...g78.winner, seed: 7 };
		const eight = g8?.winner && { ...g8.winner, seed: 8 };
		const at = (n) => (n === 7 ? seven : n === 8 ? eight : t.get(n));

		// Playoffs: each round is the winners of the one before
		const match = (x, y) => ({ x, y, g: game("playoffs", x, y) });
		const advance = (m, label = "winner") => m.g?.winner ?? holder(label);
		const r1 = [
			match(at(1), at(8) || holder("play-in", 8, "playin")),
			match(at(4), at(5)),
			match(at(3), at(6)),
			match(at(2), at(7) || holder("play-in", 7, "playin"))
		];
		const r2 = [
			match(advance(r1[0], "1/8 winner"), advance(r1[1], "4/5 winner")),
			match(advance(r1[2], "3/6 winner"), advance(r1[3], "2/7 winner"))
		];
		const cf = match(advance(r2[0]), advance(r2[1]));

		return { t, g78, g910, g8, seven, eight, r1, r2, cf, champ: cf.g?.winner ?? null };
	}

	/****************************
	 * Pieces
	 ****************************/
	// One team in a game. A team that has lost is crossed out and grayed like an eliminated row in the
	// tables, unless keepAlive (the play-in's 7/8 loser still has a game left): that team keeps its
	// color and just shows its loss.
	function slot(team, g, { tier = "direct", keepAlive = false, seedText = team.seed, trophy = false } = {}) {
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

		// data-team is the hook live.js uses for the pulsing dot, same as in the tables.
		return `<div class="slot ${tier}${out ? " out" : ""}">${seed}<div class="team" data-team="${esc(team.id)}">${team.logo ? `<img src="${esc(team.logo)}" alt="" loading="lazy">` : ""}<span class="abbr">${esc(team.abbr)}</span></div>${score}</div>`;
	}

	const placeholder = ({ label, seed, tier = "" }) =>
		`<div class="slot ${tier}"><span class="seed">${seed ? esc(seed) : ""}</span><span class="label">${esc(label)}</span></div>`;

	// A team's slot, or the placeholder standing in for it
	const entry = (item, g, opts) => ("label" in item ? placeholder(item) : slot(item, g, opts));

	const tieHtml = (...slots) => `<div class="tie">${slots.join("")}</div>`;
	const matchHtml = (m) => tieHtml(entry(m.x, m.g), entry(m.y, m.g));
	const pairHtml = (a, b) => `<div class="pair">${matchHtml(a)}${matchHtml(b)}</div>`; // two games that feed the same one

	/****************************
	 * Layout
	 ****************************/
	// One conference's half: round 1, conference semis and conference finals, left to right
	// (the east half is mirrored in CSS).
	function renderHalf(name, group, c) {
		return `<div class="conf half ${name}">
			<h5>${esc(group.name)}</h5>
			<div class="rounds${name === "east" ? " mirrored" : ""}">
				<h6>round 1</h6><h6>conf semis</h6><h6>conf finals</h6>
				<div class="round feeds">${pairHtml(c.r1[0], c.r1[1])}${pairHtml(c.r1[2], c.r1[3])}</div>
				<div class="round feeds">${pairHtml(c.r2[0], c.r2[1])}</div>
				<div class="round last">${matchHtml(c.cf)}</div>
			</div>
		</div>`;
	}

	// The hidden h5 holds the same height as the conference names beside it, so the "finals" label sits
	// on the round-label line and the finals game lines up with the conference finals. Once both teams
	// are in, their seeds carry the conference ("w3", "e2"); the winner's seed becomes the trophy.
	function renderFinals(w, e) {
		const g = game("playoffs", w.champ, e.champ);
		const one = (team, letter, label) => (team
			? slot(team, g, { seedText: g ? letter + team.seed : team.seed, trophy: g?.winner === team })
			: placeholder(holder(label)));
		return `<div class="conf finals">
			<h5 aria-hidden="true">&nbsp;</h5>
			<h6>finals</h6>
			<div class="mid">${tieHtml(one(w.champ, "w", "west champ"), one(e.champ, "e", "east champ"))}</div>
		</div>`;
	}

	// The play-in as its own little bracket, drawn in CSS:
	//
	//   7 v 8  --+--------------------------- 7
	//            |
	//            +-- 7/8 loser ------------- 8
	//            |   9/10 winner
	//   9 v 10 --+
	//
	// The 7v8 winner takes the 7 seed; its loser joins the 9v10 winner for the 8 seed. A team that wins a
	// berth turns gold, as in the bracket (the empty berths are gold too: whoever fills them is locked
	// in). The 7v8 loser stays blue because it isn't out yet; the other losers are crossed out.
	function renderPlayIn(name, c) {
		const { t, g78, g910, g8, seven, eight } = c;
		const tierOf = (g, team) => (g?.winner === team ? "direct" : "playin");
		const cell = (cls, ...slots) => `<div class="cell ${cls}">${tieHtml(...slots)}</div>`;

		return `<div class="pi ${name}">
			<div class="pi-grid">
				${cell("g78", ...[7, 8].map((n) => slot(t.get(n), g78, { tier: tierOf(g78, t.get(n)), keepAlive: g78?.loser === t.get(n) })))}
				${cell("seed7", entry(seven ?? holder("", 7, "direct")))}
				${cell("gloser", ...[g78?.loser ?? holder("7/8 loser"), g910?.winner ?? holder("9/10 winner")].map((item) => entry(item, g8, { tier: tierOf(g8, item) })))}
				${cell("seed8", entry(eight ?? holder("", 8, "direct")))}
				${cell("g910", ...[9, 10].map((n) => slot(t.get(n), g910, { tier: "playin" })))}
			</div>
		</div>`;
	}

	function render() {
		const [w, e] = groups.map(resolve);
		bracket.innerHTML = `<div class="bracket">
				${renderHalf("west", groups[0], w)}
				${renderHalf("east", groups[1], e)}
				${renderFinals(w, e)}
				<div class="conf playin-row">
					<h5>play-in</h5>
					<div class="pis">${renderPlayIn("west", w)}${renderPlayIn("east", e)}</div>
				</div>
			</div>`;

		// live.js (if loaded) adds the live dots to the bracket's teams.
		document.dispatchEvent(new CustomEvent("bracket:rendered"));
	}

	/****************************
	 * Start
	 ****************************/
	function init(rows) {
		const [west, east] = [/west/i, /east/i].map((re) => rows.find((g) => re.test(g.name)));
		const header = document.querySelector(".dashboard > header");
		const tables = document.getElementById("conferences");
		if (!west || !east || !header || !tables) return;
		if (Math.min(west.rows.length, east.rows.length) < 10) return; // no bracket without a play-in field

		groups = [west, east];
		bracket = document.createElement("div");
		bracket.id = "bracket";
		bracket.hidden = true;
		tables.after(bracket);
		render();

		// The checkbox sits on the title line (autocomplete off so a reload can't restore it checked).
		const toggle = document.createElement("label");
		toggle.className = "toggle";
		toggle.innerHTML = '<input type="checkbox" autocomplete="off" aria-controls="bracket"><span>playoffs</span>';
		box = toggle.firstElementChild;
		header.classList.add("has-toggle");
		header.append(toggle);

		const show = (on) => {
			box.checked = on;
			tables.hidden = on;
			bracket.hidden = !on;
			if (on) refreshResults();
		};
		box.addEventListener("change", () => {
			touched = true;
			show(box.checked);
		});

		// Once the regular season is over the bracket is the default view, unless they've already chosen.
		seasonOver = regularSeasonOver();
		seasonOver.then((over) => over && !touched && show(true));

		window.Playoffs = { setResults };
		setInterval(refreshResults, RESULTS_REFRESH_MS);
	}
})();
