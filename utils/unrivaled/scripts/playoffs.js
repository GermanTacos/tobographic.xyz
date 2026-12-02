"use strict";

/****************************
 *
 * Unrivaled playoff bracket
 * Unrivaled's part of the playoffs view: the playoffs' shape and when the regular season ends. Everything
 * every dashboard's bracket shares (the checkbox, series scores, eliminations, the trophy) is in
 * ../../bracket.js. Needs dashboard.js, bracket.js and standings.js. Remove this file's <script> tag and
 * the standings page works exactly as before.
 *
 * Six of the eight clubs make the playoffs. The top two get a bye; the first round is 3 v 6 and 4 v 5;
 * the semifinals are 1 v the 3/6 winner and 2 v the 4/5 winner; then the championship. Every game is a
 * single game.
 *
 ****************************/
(() => {
	const GAMES = 14; // regular-season games each club plays (56 in all, across eight clubs)

	Bracket.setup({
		tree: [[1, [3, 6]], [2, [4, 5]]],
		rounds: [
			{ label: "first round", wins: 1 },
			{ label: "semifinals", wins: 1 },
			{ label: "championship", wins: 1 }
		],
		// Seeds and berths are the table's (bye or playoff)
		teams: ({ groups, teamOf }) => new Map(groups[0].rows.map((row) => [row.seed, { ...teamOf(row), tier: row.berth }])),
		seasonOver: ({ groups }) => groups[0].rows.every((row) => Number(row.wins) + Number(row.losses) >= GAMES)
	});
})();
