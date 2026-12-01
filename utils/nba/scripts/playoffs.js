"use strict";

/****************************
 *
 * Playoff bracket
 * An optional view for the standings page: a "playoffs" checkbox on the title line swaps the tables for
 * a bracket (and once the regular season is over, the bracket is what opens by default). Until games
 * are played it is an "if the playoffs started today" bracket built from the seeds
 * the tables show; as results arrive it fills in series scores, eliminations, the play-in outcome, the
 * finals and the champion. Needs dashboard.js and standings.js (it waits for "standings:rendered" and
 * reads the rows from the event). Remove this file's <script> tag and the standings page works exactly
 * as before.
 *
 * Seeding follows the NBA format: seeds 1-6 are in, 7-10 play in. The 7v8 winner takes the 7 seed, the
 * 9v10 loser is out, and the 7v8 loser plays the 9v10 winner for the 8 seed. First round is 1v8, 4v5,
 * 3v6, 2v7, with 1/8 meeting 4/5 and 3/6 meeting 2/7.
 *
 * Results are a list of records, one per series (play-in games count as one-game series):
 *
 *   { stage: "playin" | "playoffs", a: teamId, b: teamId, aw: winsForA, bw: winsForB }
 *
 * The bracket works out who plays whom from those, so nothing else has to be told who advanced.
 * loadResults() below fills them in from ESPN; Playoffs.setResults(list) does the same by hand,
 * which is handy for previewing the finished states before the postseason starts.
 *
 * The champion's seed is replaced by #trophy (a placeholder emoji for now). The bracket redraws when
 * results change, so a script that wants to react to a click on it (the confetti easter egg) should
 * listen on document and match "#trophy", not bind to the element.
 *
 ****************************/
(() => {
	const { esc, getJSON } = Dashboard;

	const WINS_NEEDED = { playin: 1, playoffs: 4 };
	const TROPHY = "\u{1F3C6}"; // placeholder: swap for an <img> of the Larry O'Brien trophy
	const RESULTS_REFRESH_MS = 60000;

	const SCOREBOARD_URLS = [
		"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
		"https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
	];

	let groups = [];       // the standings rows, per conference
	let records = [];      // the results fed in so far
	let lookup = new Map();
	let bracket;           // the #bracket container
	let box;               // the checkbox
	let postseason = false; // the regular season is over
	let touched = false;    // the visitor has used the checkbox, so don't change it for them

	document.addEventListener("standings:rendered", (e) => init(e.detail?.groups ?? []), { once: true });

	/****************************
	 * Results
	 * Scoreboard events from the postseason window. ESPN marks playoff games with a "series" (wins so far
	 * for each team); play-in games are single games. This is written against what that feed looks like
	 * in other seasons and hasn't met a live postseason yet: if the numbers don't show up, this is the
	 * one place to adjust.
	 ****************************/
	/****************************
	 * Is the regular season over?
	 * The scoreboard names the part of the season ESPN is in (leagues[0].season.type: 1 preseason,
	 * 2 regular season, 3 postseason, 4 offseason, 5 play-in) and, during the regular season, lists every
	 * game day in leagues[0].calendar, so its last entry is the last day of the regular season (days
	 * start at midnight Pacific). The season is over once that day is, which also covers the years the
	 * schedule shifts: nothing here is a hard-coded date.
	 ****************************/
	async function regularSeasonOver() {
		const board = await getJSON(SCOREBOARD_URLS);
		const league = board?.leagues?.[0];
		const type = Number(league?.season?.type?.type ?? board?.season?.type);
		if (!Number.isFinite(type) || type < 2) return false; // unknown, or the preseason
		if (type > 2) return true;

		const days = (league.calendar ?? []).filter((d) => typeof d === "string");
		const last = Date.parse(days[days.length - 1]);
		return Number.isFinite(last) && Date.now() >= last + 24 * 60 * 60 * 1000;
	}

	function postseasonWindow() {
		const now = new Date();
		const year = now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear(); // October on counts toward next April
		return { start: new Date(year, 3, 10), end: new Date(year, 5, 30) };
	}
	const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;

	async function loadResults() {
		const { start, end } = postseasonWindow();
		if (!postseason) return null; // nothing to fetch until the regular season is over
		const board = await getJSON(SCOREBOARD_URLS.map((url) => `${url}?dates=${ymd(start)}-${ymd(end)}&limit=300`));
		return board ? parseEvents(board.events ?? []) : null;
	}

	function parseEvents(events) {
		const found = new Map(); // stage|pair -> record, keeping the newest count for each series
		for (const event of events) {
			const comp = event.competitions?.[0];
			const teams = comp?.competitors ?? [];
			if (teams.length !== 2) continue;

			const label = [event.name, event.shortName, event.season?.slug, comp.type?.text, ...(comp.notes ?? []).map((n) => n.headline)].join(" ");
			const [a, b] = teams.map((t) => String(t.team?.id ?? t.id));
			let record = null;

			if (/play-?in/i.test(label)) {
				if (!event.status?.type?.completed) continue;
				const aWon = Boolean(teams[0].winner);
				record = { stage: "playin", a, b, aw: aWon ? 1 : 0, bw: aWon ? 0 : 1 };
			} else if (comp.series?.competitors?.length === 2) {
				const wins = (id) => Number(comp.series.competitors.find((c) => String(c.id) === id)?.wins) || 0;
				record = { stage: "playoffs", a, b, aw: wins(a), bw: wins(b) };
			}
			if (!record) continue;

			const key = `${record.stage}|${pairKey(record.a, record.b)}`;
			const old = found.get(key);
			if (!old || old.aw + old.bw <= record.aw + record.bw) found.set(key, record);
		}
		return [...found.values()];
	}

	async function refreshResults() {
		if (document.hidden || !box?.checked) return;
		const list = await loadResults();
		if (list) setResults(list);
	}

	function setResults(list) {
		records = Array.isArray(list) ? list : [];
		render();
	}

	/****************************
	 * Bracket logic
	 ****************************/
	const pairKey = (x, y) => [String(x), String(y)].sort().join("|");

	// seed -> team. Uses the same fallback as the tables: a missing playoffSeed means list position.
	function seedTeams(group) {
		return new Map(group.rows.map((row, i) => {
			const seed = row.seed ?? i + 1;
			return [seed, { ...row, seed }];
		}));
	}

	// One series between two known teams: wins for each, and who has won it, if anyone.
	function game(stage, x, y) {
		if (!x || !y) return null;
		const record = lookup.get(`${stage}|${pairKey(x.id, y.id)}`);
		const winsOf = (t) => (!record ? 0 : String(record.a) === String(t.id) ? record.aw : record.bw);
		const xw = winsOf(x);
		const yw = winsOf(y);
		const winner = xw >= WINS_NEEDED[stage] ? x : yw >= WINS_NEEDED[stage] ? y : null;
		return { x, y, xw, yw, played: Boolean(record), winner, loser: winner ? (winner === x ? y : x) : null };
	}

	// A slot that nobody holds yet: { label, seed, tier }
	const holder = (label, seed, tier) => ({ label, seed, tier });

	function resolve(group) {
		const t = seedTeams(group);

		// Play-in
		const g78 = game("playin", t.get(7), t.get(8));
		const g910 = game("playin", t.get(9), t.get(10));
		const g8 = g78?.loser && g910?.winner ? game("playin", g78.loser, g910.winner) : null;

		// Whoever wins the play-in games takes the 7 and 8 seeds
		const seven = g78?.winner ? { ...g78.winner, seed: 7 } : null;
		const eight = g8?.winner ? { ...g8.winner, seed: 8 } : null;
		const at = (n) => (n === 7 ? seven : n === 8 ? eight : t.get(n));
		const pi7 = holder("play-in", 7, "playin");
		const pi8 = holder("play-in", 8, "playin");

		// Playoffs
		const tie = (stage, x, y, hx, hy) => ({ x, y, hx, hy, g: game(stage, x, y) });
		const winner = (m) => m.g?.winner ?? null;

		const r1 = [
			tie("playoffs", at(1), at(8), null, pi8),
			tie("playoffs", at(4), at(5)),
			tie("playoffs", at(3), at(6)),
			tie("playoffs", at(2), at(7), null, pi7)
		];
		const r2 = [
			tie("playoffs", winner(r1[0]), winner(r1[1]), holder("1/8 winner"), holder("4/5 winner")),
			tie("playoffs", winner(r1[2]), winner(r1[3]), holder("3/6 winner"), holder("2/7 winner"))
		];
		const cf = tie("playoffs", winner(r2[0]), winner(r2[1]), holder("winner"), holder("winner"));

		return { t, g78, g910, g8, seven, eight, r1, r2, cf, champ: winner(cf) };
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
			const mine = g.x === team ? g.xw : g.yw;
			const theirs = g.x === team ? g.yw : g.xw;
			const won = g.winner === team;
			const lost = g.loser === team;
			const tone = won ? "win" : lost ? (keepAlive ? "loss" : "dim") : "";
			out = lost && !keepAlive;
			score = `<span class="score ${tone}">${mine}-${theirs}</span>`;
		}

		const seed = trophy
			? `<span class="seed trophy" id="trophy" role="img" aria-label="champion">${TROPHY}</span>`
			: `<span class="seed">${esc(seedText)}</span>`;

		// data-team is the hook live.js uses for the pulsing dot, same as in the tables.
		return `<div class="slot ${tier}${out ? " out" : ""}">${seed}<div class="team" data-team="${esc(team.id)}">${team.logo ? `<img src="${esc(team.logo)}" alt="" loading="lazy">` : ""}<span class="abbr">${esc(team.abbr)}</span></div>${score}</div>`;
	}

	function placeholder(h = holder("tbd")) {
		return `<div class="slot tbd ${h.tier ?? ""}"><span class="seed">${h.seed ? esc(h.seed) : ""}</span><span class="label">${esc(h.label)}</span></div>`;
	}

	const side = (team, g, hold, opts) => (team ? slot(team, g, opts) : placeholder(hold ?? undefined));
	const tieHtml = (...slots) => `<div class="tie">${slots.join("")}</div>`;
	const pairHtml = (a, b) => `<div class="pair">${a}${b}</div>`; // two ties that feed the same game
	const matchHtml = (m) => tieHtml(side(m.x, m.g, m.hx), side(m.y, m.g, m.hy));

	/****************************
	 * Layout
	 ****************************/
	// One conference's half: round 1, conference semis and conference finals, left to right
	// (the east half is mirrored in CSS).
	function renderHalf(sideName, group, c) {
		return `<div class="conf half ${sideName}">
			<h5>${esc(group.name)}</h5>
			<div class="rounds${sideName === "east" ? " mirrored" : ""}">
				<h6>round 1</h6><h6>conf semis</h6><h6>conf finals</h6>
				<div class="round feeds">${pairHtml(matchHtml(c.r1[0]), matchHtml(c.r1[1]))}${pairHtml(matchHtml(c.r1[2]), matchHtml(c.r1[3]))}</div>
				<div class="round feeds fed">${pairHtml(matchHtml(c.r2[0]), matchHtml(c.r2[1]))}</div>
				<div class="round fed last">${matchHtml(c.cf)}</div>
			</div>
		</div>`;
	}

	// The hidden h5 holds the same height as the conference names beside it, so the "finals" label sits
	// on the round-label line and the finals game lines up with the conference finals. Once both teams
	// are in, their seeds carry the conference ("w3", "e2"); the winner's seed becomes the trophy.
	function renderFinals(w, e) {
		const both = Boolean(w.champ && e.champ);
		const g = game("playoffs", w.champ, e.champ);
		const one = (team, letter, hold) => (team
			? slot(team, g, { seedText: both ? letter + team.seed : team.seed, trophy: g?.winner === team })
			: placeholder(hold));
		return `<div class="conf finals">
			<h5 aria-hidden="true">&nbsp;</h5>
			<h6>finals</h6>
			<div class="mid">${tieHtml(one(w.champ, "w", holder("west champ")), one(e.champ, "e", holder("east champ")))}</div>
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
	// The 7v8 winner takes the 7 seed; its loser joins the 9v10 winner for the 8 seed. Whoever wins a
	// berth turns gold, as in the bracket (the empty 7 and 8 berths are gold too: whoever fills them is locked in);
	// the 7v8 loser stays blue (it isn't out yet), the rest are crossed out.
	function renderPlayIn(sideName, c) {
		const { t, g78, g910, g8, seven, eight } = c;
		const cell = (name, html) => `<div class="cell ${name}">${html}</div>`;
		const berthFor = (team, n) => (team ? tieHtml(slot(team, null)) : tieHtml(placeholder(holder("", n, "direct"))));
		const winnerTier = (g, team) => (g?.winner === team ? "direct" : "playin");

		const first78 = slot(t.get(7), g78, { tier: winnerTier(g78, t.get(7)), keepAlive: g78?.loser === t.get(7), seedText: t.get(7).seed });
		const second78 = slot(t.get(8), g78, { tier: winnerTier(g78, t.get(8)), keepAlive: g78?.loser === t.get(8), seedText: t.get(8).seed });

		const loser = g78?.loser;
		const w910 = g910?.winner;
		const g8Html = tieHtml(
			loser ? slot(loser, g8, { tier: winnerTier(g8, loser) }) : placeholder(holder("7/8 loser")),
			w910 ? slot(w910, g8, { tier: winnerTier(g8, w910) }) : placeholder(holder("9/10 winner"))
		);

		return `<div class="pi ${sideName}">
			<div class="pi-grid">
				${cell("g78", tieHtml(first78, second78))}
				${cell("seed7", berthFor(seven, 7))}
				${cell("gloser", g8Html)}
				${cell("seed8", berthFor(eight, 8))}
				${cell("g910", tieHtml(slot(t.get(9), g910, { tier: "playin" }), slot(t.get(10), g910, { tier: "playin" })))}
			</div>
		</div>`;
	}

	/****************************
	 * Start
	 ****************************/
	function render() {
		const west = groups.find((g) => /west/i.test(g.name));
		const east = groups.find((g) => /east/i.test(g.name));
		lookup = new Map(records.map((r) => [`${r.stage}|${pairKey(r.a, r.b)}`, r]));

		const w = resolve(west);
		const e = resolve(east);
		bracket.innerHTML = `<div class="bracket">
				${renderHalf("west", west, w)}
				${renderHalf("east", east, e)}
				${renderFinals(w, e)}
				<div class="conf playin-row">
					<h5>play-in</h5>
					<div class="pis">${renderPlayIn("west", w)}${renderPlayIn("east", e)}</div>
				</div>
			</div>`;

		// live.js (if loaded) adds the live dots to the bracket's teams.
		document.dispatchEvent(new CustomEvent("bracket:rendered"));
	}

	function init(rows) {
		const west = rows.find((g) => /west/i.test(g.name));
		const east = rows.find((g) => /east/i.test(g.name));
		if (!west || !east || Math.min(west.rows.length, east.rows.length) < 10) return; // no bracket without a play-in field

		const dashboard = document.querySelector(".dashboard");
		const conferences = document.getElementById("conferences");
		const header = dashboard?.querySelector(":scope > header");
		if (!dashboard || !conferences || !header) return;

		groups = rows;
		bracket = document.createElement("div");
		bracket.id = "bracket";
		bracket.hidden = true;
		conferences.after(bracket);
		render();

		// A checkbox on the title line, off by default (autocomplete off so a reload can't restore it checked).
		const toggle = document.createElement("label");
		toggle.className = "toggle";
		box = document.createElement("input");
		box.type = "checkbox";
		box.autocomplete = "off";
		box.setAttribute("aria-controls", "bracket");
		const text = document.createElement("span");
		text.textContent = "playoffs";
		toggle.append(box, text);
		const show = (on) => {
			box.checked = on;
			conferences.hidden = on;
			bracket.hidden = !on;
			if (on) refreshResults();
		};
		box.addEventListener("change", () => {
			touched = true;
			show(box.checked);
		});
		header.classList.add("has-toggle");
		header.append(toggle);

		window.Playoffs = { setResults };
		setInterval(refreshResults, RESULTS_REFRESH_MS);

		// Once the regular season is over the bracket is the default view (unless they've already chosen).
		regularSeasonOver().then((over) => {
			postseason = over;
			if (over && !touched) show(true);
		});
	}
})();
