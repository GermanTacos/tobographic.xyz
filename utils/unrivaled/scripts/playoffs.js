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
	const { result } = Bracket;

	// A season starts in January and ends in March, so its year is the calendar year: the standings and
	// the playoffs page stay on 2026 until the 2027 season begins on January 1.
	const playoffsUrl = () => `https://www.unrivaled.basketball/playoffs/${new Date().getFullYear()}`;

	// Lowercase letters, digits and #, nothing else: "#6 Vinyl Vinyl82" becomes "#6vinylvinyl82".
	const compact = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9#]/g, "");

	// A link to a game: its id, and the rest of the path (the bracket links to the game itself, the schedule
	// to its box score and video).
	const gameLink = (a) => {
		const [, id, path] = /\/game\/([a-z0-9]+)(\/[^?#]*)?/i.exec(a.getAttribute("href")) ?? [];
		return { id, path };
	};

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

	// The games the schedule marks "Final". The page writes it once per group of games (a round's day), in
	// the group's header, so a "Final" covers every game in the smallest block around it that has game
	// links in it. A group still being played doesn't say "Final", so none of its games are counted.
	function finalGames(doc) {
		const finals = new Set();
		const texts = doc.createTreeWalker(doc.body ?? doc, 4); // 4: text nodes
		while (texts.nextNode()) {
			if (!/^final\b/i.test(texts.currentNode.nodeValue.trim())) continue; // "Final", "Final/OT"
			for (let el = texts.currentNode.parentElement; el; el = el.parentElement) {
				const ids = [...el.querySelectorAll("a[href]")].map((a) => gameLink(a).id).filter(Boolean);
				if (ids.length) {
					ids.forEach((id) => finals.add(id));
					break;
				}
			}
		}
		return finals;
	}

	async function loadResults({ groups, teamOf }) {
		const url = playoffsUrl();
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
		const finals = finalGames(doc);

		const records = new Map(); // by game, since a page can list a game more than once
		const links = new Map();
		for (const link of doc.querySelectorAll("a[href]")) {
			const { id, path } = gameLink(link);
			if (id && !path && !links.has(id)) links.set(id, link);
		}
		for (const [id, link] of links) {
			const sides = readGame(link, clubs);
			const [a, b] = sides ?? [];
			const note = !sides ? "isn't two known clubs"
				: a.score === null || b.score === null || a.score === b.score ? "not played yet"
				: !finals.has(id) ? "has scores but the schedule doesn't say Final" : "";
			if (note) console.info(`[bracket] game ${id} ${note}:`, compact(link.textContent));
			else records.set(id, result(a.id, a.score, b.id, b.score));
		}
		console.info(`[bracket] ${url}: ${html.length} bytes, ${links.size} game links, ${finals.size} marked Final, ${records.size} read`);
		return [...records.values()];
	}

	Bracket.setup({
		tree: [[1, [3, 6]], [2, [4, 5]]],
		rounds: [
			{ label: "first round", wins: 1 },
			{ label: "semifinals", wins: 1 },
			{ label: "championship", wins: 1 }
		],
		games: 14, // regular-season games each club plays (56 in all, across eight clubs)
		loadResults
	});
})();