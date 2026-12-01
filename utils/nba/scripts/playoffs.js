"use strict";

/****************************
 *
 * Playoff bracket
 * An optional view for the standings page: a "playoffs" checkbox on the title line swaps the tables for
 * an "if the playoffs started today" bracket, built from the seeds the tables already show. Needs
 * dashboard.js and standings.js (it waits for "standings:rendered" and reads the rows from the event).
 * Nothing here is a result: every game after the first round is an empty slot. Remove this file's
 * <script> tag (and playoffs.css) and the standings page works exactly as before.
 *
 * Seeding follows the NBA format: seeds 1-6 are in, 7-10 play in. The 7v8 winner takes the 7 seed,
 * the 9v10 loser is out, and the 7v8 loser plays the 9v10 winner for the 8 seed. First round is
 * 1v8, 4v5, 3v6, 2v7, with 1/8 meeting 4/5 and 3/6 meeting 2/7.
 *
 ****************************/
(() => {
	const { esc } = Dashboard;

	document.addEventListener("standings:rendered", (e) => init(e.detail?.groups ?? []), { once: true });

	/****************************
	 * Pieces
	 ****************************/
	// Same tiers as the tables: gold for the top six, steel blue for the play-in.
	const berth = (seed) => (seed <= 6 ? "direct" : "playin");

	// seed -> team. Uses the same fallback as the tables: a missing playoffSeed means list position.
	function seedTeams(group) {
		return new Map(group.rows.map((row, i) => {
			const seed = row.seed ?? i + 1;
			return [seed, { ...row, seed }];
		}));
	}

	// data-team is the hook live.js uses for the pulsing dot, same as in the tables.
	function teamSlot(team) {
		if (!team) return placeholder("tbd");
		return `<div class="slot ${berth(team.seed)}"><span class="seed">${esc(team.seed)}</span><div class="team" data-team="${esc(team.id)}">${team.logo ? `<img src="${esc(team.logo)}" alt="" loading="lazy">` : ""}<span class="abbr">${esc(team.abbr)}</span></div></div>`;
	}

	// A slot nobody holds yet. Give it a seed to show the number (the 7 and 8 slots); those two are
	// playoff berths, so they take the playoff color even though 7 and 8 are play-in seeds today.
	function placeholder(label, seed) {
		return `<div class="slot tbd ${seed ? "direct" : ""}"><span class="seed">${seed ? esc(seed) : ""}</span><span class="label">${esc(label)}</span></div>`;
	}

	const tie = (...slots) => `<div class="tie">${slots.join("")}</div>`;
	const pair = (a, b) => `<div class="pair">${a}${b}</div>`; // two ties that feed the same game

	/****************************
	 * Layout
	 ****************************/
	// One conference's half: round 1, round 2 and the conference finals, left to right
	// (the east half is mirrored in CSS).
	function renderHalf(side, group) {
		const at = (n) => teamSlot(seedTeams(group).get(n));
		const round1 = pair(tie(at(1), placeholder("play-in", 8)), tie(at(4), at(5)))
			+ pair(tie(at(3), at(6)), tie(at(2), placeholder("play-in", 7)));
		const round2 = pair(
			tie(placeholder("1/8 winner"), placeholder("4/5 winner")),
			tie(placeholder("3/6 winner"), placeholder("2/7 winner"))
		);
		const confFinals = tie(placeholder("winner"), placeholder("winner"));

		return `<div class="half ${side}">
			<h5>${esc(group.name)}</h5>
			<div class="rounds">
				<h6>round 1</h6><h6>conf semis</h6><h6>conf finals</h6>
				<div class="round feeds">${round1}</div>
				<div class="round feeds fed">${round2}</div>
				<div class="round fed last">${confFinals}</div>
			</div>
		</div>`;
	}

	// The hidden h5 holds the same height as the conference names beside it, so the "finals" label
	// sits on the round-label line and the finals game lines up with the conference finals.
	function renderFinals() {
		return `<div class="finals">
			<h5 aria-hidden="true">&nbsp;</h5>
			<h6>finals</h6>
			<div class="mid">${tie(placeholder("west champ"), placeholder("east champ"))}</div>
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
	// The 7v8 winner takes the 7 seed; its loser joins the 9v10 winner for the 8 seed.
	function renderPlayIn(side, group) {
		const at = (n) => teamSlot(seedTeams(group).get(n));
		const cell = (name, html) => `<div class="cell ${name}">${html}</div>`;
		return `<div class="pi ${side}">
			<div class="pi-grid">
				${cell("g78", tie(at(7), at(8)))}
				${cell("seed7", tie(placeholder("", 7)))}
				${cell("gloser", tie(placeholder("7/8 loser"), placeholder("9/10 winner")))}
				${cell("seed8", tie(placeholder("", 8)))}
				${cell("g910", tie(at(9), at(10)))}
			</div>
		</div>`;
	}

	/****************************
	 * Start
	 ****************************/
	function init(groups) {
		const west = groups.find((g) => /west/i.test(g.name));
		const east = groups.find((g) => /east/i.test(g.name));
		if (!west || !east || Math.min(west.rows.length, east.rows.length) < 10) return; // no bracket without a play-in field

		const dashboard = document.querySelector(".dashboard");
		const conferences = document.getElementById("conferences");
		const header = dashboard?.querySelector(":scope > header");
		if (!dashboard || !conferences || !header) return;

		const bracket = document.createElement("div");
		bracket.id = "bracket";
		bracket.hidden = true;
		bracket.innerHTML = `<div class="bracket">
				${renderHalf("west", west)}
				${renderFinals()}
				${renderHalf("east", east)}
				<div class="playin-row">
					<h5>play-in</h5>
					<div class="pis">${renderPlayIn("west", west)}${renderPlayIn("east", east)}</div>
				</div>
			</div>`;
		conferences.after(bracket);

		// A checkbox on the title line, off by default (autocomplete off so a reload can't restore it checked).
		const toggle = document.createElement("label");
		toggle.className = "toggle";
		const box = document.createElement("input");
		box.type = "checkbox";
		box.autocomplete = "off";
		box.setAttribute("aria-controls", "bracket");
		const text = document.createElement("span");
		text.textContent = "playoffs";
		toggle.append(box, text);
		box.addEventListener("change", () => {
			conferences.hidden = box.checked;
			bracket.hidden = !box.checked;
		});
		header.classList.add("has-toggle");
		header.append(toggle);

		// live.js (if loaded) adds the live dots to the bracket's teams.
		document.dispatchEvent(new CustomEvent("bracket:rendered"));
	}
})();
