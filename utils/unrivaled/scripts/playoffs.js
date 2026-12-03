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
 * Results come from the league's own playoffs page (/playoffs/{year}). Its bracket lists every game as a
 * link whose text reads "#6 Vinyl Vinyl82 #3 Laces Laces69" (seed, club, score, twice) and its schedule
 * marks each game "Final" when it's over. Written against the 2026 page: if the 2027 one is laid out
 * differently, readGame() and isFinal() below are the places to adjust.
 *
 ****************************/
(() => {
	const { fetchText } = Dashboard;

	const GAMES = 14; // regular-season games each club plays (56 in all, across eight clubs)
	const playoffsUrl = (year) => `https://www.unrivaled.basketball/playoffs/${year}`;

	// A season starts in January and ends in March, so its year is the calendar year: the standings and
	// the playoffs page stay on 2026 until the 2027 season begins on January 1.
	const playoffYear = () => new Date().getFullYear();

	// Lowercase letters, digits and #, nothing else: "#6 Vinyl Vinyl82" becomes "#6vinylvinyl82".
	const compact = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9#]/g, "");

	// Both sides of a bracket link as { id, score }, or null if it isn't a game between two known clubs.
	// A club's name is written twice (its logo's name, then the name itself), so either spelling matches.
	function readGame(link, clubs) {
		const sides = compact(link.textContent).split("#").slice(1).map((part) => {
			const [, name, score] = /^\d+([a-z]+?)(\d*)$/.exec(part) ?? [];
			const id = name && (clubs.get(name) ?? clubs.get(name.slice(0, name.length / 2)));
			return id ? { id, score: score === "" ? null : Number(score) } : null;
		});
		return sides.length === 2 && sides.every(Boolean) ? sides : null;
	}

	// A game is over when its card in the schedule says "Final". The card is the largest block around the
	// game's box-score link that holds no other game's links. null if the schedule doesn't list the game.
	function isFinal(doc, id) {
		const link = doc.querySelector(`a[href*="/game/${id}/"]`);
		if (!link) return null;
		let card = link;
		while (card.parentElement && ![...card.parentElement.querySelectorAll('a[href*="/game/"]')].some((a) => !a.getAttribute("href").includes(`/game/${id}`))) {
			card = card.parentElement;
		}
		// "Final" is a text of its own; the card's whole text would run it into the club names beside it
		const texts = doc.createTreeWalker(card, 4); // 4: text nodes
		while (texts.nextNode()) if (/^final\b/i.test(texts.currentNode.nodeValue.trim())) return true; // "Final", "Final/OT"
		return false;
	}

	async function loadResults({ groups, teamOf }) {
		const url = playoffsUrl(playoffYear());
		const html = await fetchText(url);
		if (!html) {
			console.warn("[bracket] couldn't read", url, "(if the request was refused, the proxy worker may need /playoffs/ on its allowlist)");
			return null;
		}

		const doc = new DOMParser().parseFromString(html, "text/html");
		const clubs = new Map(groups[0].rows.map((row) => {
			const team = teamOf(row);
			return [compact(team.attrs["data-club"]), team.id];
		}));

		const records = new Map(); // by game, since a page can list a game more than once
		const seen = new Set();
		for (const link of doc.querySelectorAll("a[href]")) {
			const id = /\/game\/([a-z0-9]+)\/?(?:[?#].*)?$/i.exec(link.getAttribute("href"))?.[1];
			if (!id || seen.has(id)) continue;
			seen.add(id);
			const sides = readGame(link, clubs);
			if (!sides) {
				console.info("[bracket] a game link that isn't two known clubs:", id, compact(link.textContent));
				continue;
			}
			if (sides.some((side) => side.score === null) || sides[0].score === sides[1].score) continue; // not played yet
			if (isFinal(doc, id) === false) continue; // still going
			const [a, b] = sides;
			records.set(id, { stage: "playoffs", a: a.id, b: b.id, aw: a.score > b.score ? 1 : 0, bw: b.score > a.score ? 1 : 0 });
		}
		console.info(`[bracket] ${url}: ${html.length} bytes, ${seen.size} game links, ${records.size} finished games`);
		return [...records.values()];
	}

	Bracket.setup({
		tree: [[1, [3, 6]], [2, [4, 5]]],
		rounds: [
			{ label: "first round", wins: 1 },
			{ label: "semifinals", wins: 1 },
			{ label: "championship", wins: 1 }
		],
		// Seeds and berths are the table's (bye or playoff)
		teams: ({ groups, teamOf }) => new Map(groups[0].rows.map((row) => [row.seed, { ...teamOf(row), tier: row.berth }])),
		seasonOver({ groups }) {
			const played = groups[0].rows.map((row) => Number(row.wins) + Number(row.losses));
			const over = played.every((n) => n >= GAMES);
			if (!over) console.info(`[bracket] games played by each club: ${played.join(", ")} (the season is over at ${GAMES})`);
			return over;
		},
		loadResults
	});
})();