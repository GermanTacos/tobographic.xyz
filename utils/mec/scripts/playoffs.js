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
 * Results come from the NCAA scoreboard live.js already reads (ncaa-api.henrygd.me), one request per
 * tournament day. The tournament is played Wednesday to Sunday of the first week of March, after the
 * regular season, so only those five days are read: that keeps a late regular-season game between two
 * of the same schools from being taken for a tournament game. UNVERIFIED against a live tournament, like
 * live.js: the field names follow its reading of the feed, and loadResults() is the place to adjust.
 *
 ****************************/
(() => {
	const { getJSON } = Dashboard;
	const { result } = Bracket;

	const NCAA = "https://ncaa-api.henrygd.me";
	const pad = (n) => String(n).padStart(2, "0");
	const dayUrl = (d) => `${NCAA}/scoreboard/basketball-men/d2/${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;

	// Wednesday through Sunday of the first week of March. The tournament belongs to the calendar year
	// the standings are in (the season ends in March), so the year is simply this year.
	function tournamentDays(year) {
		const wednesday = 1 + (3 - new Date(year, 2, 1).getDay() + 7) % 7;
		return [0, 1, 2, 3, 4].map((i) => new Date(year, 2, wednesday + i));
	}

	// Finished games between two schools in the table. A school's name comes several ways in the feed
	// ("short", "full", "seo", "char6"); the table's data-match holds every spelling it accepts.
	async function loadResults({ groups, teamOf }) {
		const ids = new Map();
		for (const row of groups[0].rows) {
			const team = teamOf(row);
			for (const name of team.attrs["data-match"].split("|")) ids.set(name, team.id);
		}
		const idOf = (side) => Object.values(side?.names ?? {}).map((name) => ids.get(norm(name))).find(Boolean);

		const now = new Date();
		const boards = await Promise.all(tournamentDays(now.getFullYear()).filter((d) => d <= now).map((d) => getJSON(dayUrl(d))));
		if (!boards.some(Boolean)) return null; // the feed didn't answer: keep what's showing

		return boards.flatMap((board) => board?.games ?? []).flatMap(({ game }) => {
			const [a, b] = [idOf(game?.home), idOf(game?.away)];
			const [aScore, bScore] = [Number(game?.home?.score), Number(game?.away?.score)];
			const final = String(game?.gameState).toLowerCase() === "final";
			return final && a && b && aScore !== bScore ? [result(a, aScore, b, bScore)] : [];
		});
	}

	Bracket.setup({
		tree: [[[1, [8, 9]], [4, 5]], [[3, 6], [2, [7, 10]]]],
		rounds: [
			{ label: "first round", wins: 1 },
			{ label: "quarterfinals", wins: 1 },
			{ label: "semifinals", wins: 1 },
			{ label: "championship", wins: 1 }
		],
		games: 22, // conference games each school plays: home and away against the other eleven
		loadResults
	});
})();