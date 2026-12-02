"use strict";

/****************************
 *
 * MEC tournament bracket
 * The MEC's part of the playoffs view: the tournament's shape and when the regular season ends. Everything
 * every dashboard's bracket shares (the checkbox, series scores, eliminations, the trophy) is in
 * ../../bracket.js. Needs dashboard.js, bracket.js and standings.js. Remove this file's <script> tag and
 * the standings page works exactly as before.
 *
 * The top ten of the twelve schools make the tournament, seeded on conference record (the # column).
 * The top six get a bye. The first round is 7 v 10 and 8 v 9; the quarterfinals are 1 v 8/9, 4 v 5,
 * 3 v 6 and 2 v 7/10; then the semifinals and the championship. Every game is a single game.
 *
 ****************************/
(() => {
	const CONF_GAMES = 22; // conference games each school plays: home and away against the other eleven

	Bracket.setup({
		tree: [[[1, [8, 9]], [4, 5]], [[3, 6], [2, [7, 10]]]],
		rounds: [
			{ label: "first round", wins: 1 },
			{ label: "quarterfinals", wins: 1 },
			{ label: "semifinals", wins: 1 },
			{ label: "championship", wins: 1 }
		],
		// Seeds and berths are the table's (conference order, bye or tournament)
		teams: ({ groups, teamOf }) => new Map(groups[0].rows.map((row) => [row.seed, { ...teamOf(row), tier: row.berth || "direct" }])),
		seasonOver: ({ groups }) => groups[0].rows.every((row) => row.w + row.l >= CONF_GAMES)
	});
})();
