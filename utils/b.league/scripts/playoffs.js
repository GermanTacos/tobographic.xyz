"use strict";

/****************************
 *
 * B.LEAGUE championship bracket
 * B.LEAGUE's part of the playoffs view: who is seeded where, the championship's shape and when the regular
 * season ends. Everything every dashboard's bracket shares (the checkbox, series scores, eliminations, the
 * trophy) is in ../../bracket.js. Needs dashboard.js, bracket.js and standings.js. Remove this file's
 * <script> tag and the standings page works exactly as before.
 *
 * Eight clubs qualify: the top 3 of each conference, plus the 2 best records of the rest (the table's
 * "playoff" and "wildcard"). The quarterfinals are 1 v 8, 4 v 5, 3 v 6 and 2 v 7, then the semifinals and
 * the finals. The quarterfinals and semifinals are best of 3, the finals best of 5.
 *
 ****************************/
(() => {
	const GAMES = 60; // regular-season games each club plays

	const winRate = (row) => {
		const games = Number(row.wins) + Number(row.losses);
		return games > 0 ? Number(row.wins) / games : 0;
	};
	// Best record first; the table's point differential breaks ties, as it does for the wildcards.
	const byRecord = (a, b) => winRate(b) - winRate(a) || b.diff - a.diff;

	// ASSUMED seeding: the two conference leaders are seeds 1 and 2, the two runners-up 3 and 4, the two
	// third-placed clubs 5 and 6, and the wildcards 7 and 8, each pair in order of record. If the league
	// seeds the eight another way (say, purely by record), this is the one place to change it.
	function seeded({ groups }) {
		const order = [];
		for (let place = 0; place < 3; place++) order.push(...groups.map((g) => g.rows[place]).filter(Boolean).sort(byRecord));
		order.push(...groups.flatMap((g) => g.rows.filter((row) => row.berth === "wildcard")).sort(byRecord));
		return order;
	}

	Bracket.setup({
		tree: [[[1, 8], [4, 5]], [[3, 6], [2, 7]]],
		rounds: [
			{ label: "quarterfinals", wins: 2 },
			{ label: "semifinals", wins: 2 },
			{ label: "finals", wins: 3 }
		],
		teams(detail) {
			return new Map(seeded(detail).map((row, i) => [i + 1, { ...detail.teamOf(row), tier: row.berth }]));
		},
		seasonOver: ({ groups }) => groups.every((g) => g.rows.every((row) => Number(row.wins) + Number(row.losses) >= GAMES))
	});
})();
