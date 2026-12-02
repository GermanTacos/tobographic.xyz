"use strict";

/****************************
 *
 * NBA playoff bracket
 * The NBA's own part of the playoffs view: the seeding rules, the two-conference layout with the finals
 * between them and the play-in underneath, and where results and the end of the regular season come
 * from. Everything every dashboard's bracket shares (the checkbox, series scores, eliminations, the
 * trophy) is in ../../bracket.js. Needs dashboard.js, bracket.js and standings.js. Remove this file's
 * <script> tag and the standings page works exactly as before.
 *
 * Seeding follows the NBA format: seeds 1-6 are in, 7-10 play in. The 7v8 winner takes the 7 seed, the
 * 9v10 loser is out, and the 7v8 loser plays the 9v10 winner for the 8 seed. First round is 1v8, 4v5,
 * 3v6, 2v7, with 1/8 meeting 4/5 and 3/6 meeting 2/7.
 *
 ****************************/
(() => {
	const { esc, getJSON } = Dashboard;
	const { keyOf, game, holder, slot, placeholder, entry, tieHtml, matchHtml, pairHtml } = Bracket.parts;

	const DAY_MS = 24 * 60 * 60 * 1000;
	const SCOREBOARD_URLS = [
		"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
		"https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
	];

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

	/****************************
	 * Bracket logic
	 ****************************/
	// seed -> team. Uses the same fallback as the tables: a missing playoffSeed means list position.
	const seedTeams = (group) => new Map(group.rows.map((row, i) => {
		const seed = row.seed ?? i + 1;
		return [seed, { ...row, seed }];
	}));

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

	const conferences = ({ groups }) => [/west/i, /east/i].map((re) => groups.find((g) => re.test(g.name)));

	Bracket.setup({
		ready: (detail) => conferences(detail).every((g) => g?.rows.length >= 10), // no bracket without a play-in field
		seasonOver: regularSeasonOver,
		loadResults,
		render(detail) {
			const [west, east] = conferences(detail);
			const [w, e] = [west, east].map(resolve);
			return `<div class="bracket">
				${renderHalf("west", west, w)}
				${renderHalf("east", east, e)}
				${renderFinals(w, e)}
				<div class="conf playin-row">
					<h5>play-in</h5>
					<div class="pis">${renderPlayIn("west", w)}${renderPlayIn("east", e)}</div>
				</div>
			</div>`;
		}
	});
})();
