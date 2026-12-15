/*
 * Copyright © 2023-2026 Metreeca srl
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { Router } from "@grafctory/clay/router";
import { createElement, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useQuery } from "./query.js";


describe("useQuery()", () => {

	const route = "/catalogue/";
	const key = `${route}#query`;


	function mount(): () => ReturnType<typeof useQuery> {

		const queries = vi.fn<(query: ReturnType<typeof useQuery>) => void>();

		function Probe() {

			queries(useQuery());

			return null;

		}

		act(() => render(createElement(Router, { children: createElement(Probe, {}) }), document.body));

		return () => queries.mock.lastCall![0]; // test harness: Probe has rendered at least once

	}


	beforeEach(async () => {
		history.replaceState(null, "", route);
		sessionStorage.clear();
	});

	afterEach(async () => {
		act(() => render(null, document.body));
	});


	describe("reading", () => {

		it("should start empty where no place holds criteria", async () => {
			expect(mount()()[0]).toEqual({});
		});

		it("should read empty criteria on an explicit empty query, whatever the session holds for the route", async () => {

			history.replaceState(null, "", `${route}?`);
			sessionStorage.setItem(key, "~label=%22session%22");

			expect(mount()()[0]).toEqual({});

		});

		it("should not read a query mark in the hash as an explicit empty query", async () => {

			history.replaceState(null, "", `${route}#top?`);
			sessionStorage.setItem(key, "~label=%22session%22");

			expect(mount()()[0]).toEqual({ "~label": "session" });

		});

		it("should read the criteria from the location query before the session", async () => {

			history.replaceState(null, "", `${route}?~label=%22query%22`);
			sessionStorage.setItem(key, "~label=%22session%22");

			expect(mount()()[0]).toEqual({ "~label": "query" });

		});

		it("should read the criteria last written in the session where the location holds none", async () => {

			sessionStorage.setItem(key, "~label=%22session%22");

			expect(mount()()[0]).toEqual({ "~label": "session" });

		});

		it("should skip a malformed location query", async () => {

			history.replaceState(null, "", `${route}?%%%`);
			sessionStorage.setItem(key, "~label=%22session%22");

			expect(mount()()[0]).toEqual({ "~label": "session" });

		});

		it("should resolve root-relative references against the location", async () => {

			history.replaceState(null, "", `${route}?%3Funiversity=%22%2Funiversities%2Fcoimbra%22`);

			expect(mount()()[0]).toEqual({ "?university": `${location.origin}/universities/coimbra` });

		});

		it("should keep the criteria read in the location as the component mounts", async () => {

			sessionStorage.setItem(key, "~label=%22session%22");

			mount();

			expect(location.search).toBe("?~label=session");

		});

		it("should drop the bare query mark of an explicit empty query, the path and the hash in place", async () => {

			history.replaceState(null, "", `${route}?#top`);

			mount();

			expect(location.href).toBe(`${location.origin}${route}#top`);

		});

		it("should keep the empty criteria of an explicit empty query in the session, under the route", async () => {

			history.replaceState(null, "", `${route}?`);
			sessionStorage.setItem(key, "~label=%22session%22");

			mount();

			expect(sessionStorage.getItem(key)).toBe("");

		});

	});

	describe("writing", () => {

		it("should hand over the criteria written", async () => {

			const query = mount();

			act(() => query()[1]({ "~label": "art" }));

			expect(query()[0]).toEqual({ "~label": "art" });

		});

		it("should keep the criteria written in the location query, the path and the hash in place", async () => {

			history.replaceState(null, "", `${route}#top`);

			const query = mount();

			act(() => query()[1]({ "~label": "art" }));

			expect(`${location.pathname}${location.search}${location.hash}`).toBe(`${route}?~label=art#top`);

		});

		it("should keep references on the location origin root-relative", async () => {

			const query = mount();

			act(() => query()[1]({ "?university": [`${location.origin}/universities/coimbra`] }));

			expect(location.search).toBe("?university=/universities/coimbra");

		});

		it("should add no history entry, leaving the state of the current one alone", async () => {

			history.replaceState({ page: "state" }, "", route);

			const query = mount();
			const length = history.length;

			act(() => query()[1]({ "~label": "art" }));

			expect(history.state).toEqual({ page: "state" });
			expect(history.length).toBe(length);

		});

		it("should keep the criteria written in the session, under the route", async () => {

			const query = mount();

			act(() => query()[1]({ "~label": "art" }));

			expect(sessionStorage.getItem(key)).toBe("~label=art");

		});

		it("should leave the location with no query on empty criteria", async () => {

			history.replaceState(null, "", `${route}?~label=%22art%22`);

			const query = mount();

			act(() => query()[1]({}));

			expect(location.search).toBe("");

		});

	});

	describe("history entries", () => {

		/**
		 * A stand-in for the Navigation API, which happy-dom lacks: the hook reads only the key of the current entry.
		 */
		const navigation = Object.assign(new EventTarget(), { currentEntry: { key: "entry" } });

		beforeEach(async () => {
			vi.stubGlobal("navigation", navigation);
		});

		afterEach(async () => {
			vi.unstubAllGlobals();
		});


		it("should read empty criteria on an explicit empty query, whatever the session holds for the entry", async () => {

			history.replaceState(null, "", `${route}?`);
			sessionStorage.setItem("entry#query", "~label=%22entry%22");
			sessionStorage.setItem(key, "~label=%22session%22");

			expect(mount()()[0]).toEqual({});

		});

		it("should read the location query first on a recorded entry", async () => {

			history.replaceState(null, "", `${route}?~label=%22query%22`);
			sessionStorage.setItem("entry#query", "");

			expect(mount()()[0]).toEqual({ "~label": "query" });

		});

		it("should read empty criteria on an entry recorded with none, whatever the session holds for the route", async () => {

			sessionStorage.setItem("entry#query", "");
			sessionStorage.setItem(key, "~label=%22session%22");

			expect(mount()()[0]).toEqual({});

		});

		it("should leave the location of an entry recorded with no criteria unchanged", async () => {

			sessionStorage.setItem("entry#query", "");
			sessionStorage.setItem(key, "~label=%22session%22");

			mount();

			expect(location.search).toBe("");

		});

		it("should read the criteria last written for the route on an entry not recorded yet", async () => {

			sessionStorage.setItem("other#query", "");
			sessionStorage.setItem(key, "~label=%22session%22");

			expect(mount()()[0]).toEqual({ "~label": "session" });

		});

		it("should keep the empty criteria of an explicit empty query in the session, under the entry", async () => {

			history.replaceState(null, "", `${route}?`);
			sessionStorage.setItem("entry#query", "~label=%22entry%22");

			mount();

			expect(sessionStorage.getItem("entry#query")).toBe("");

		});

		it("should keep the criteria written in the session, under the entry", async () => {

			const query = mount();

			act(() => query()[1]({ "~label": "art" }));
			act(() => query()[1]({}));

			expect(sessionStorage.getItem("entry#query")).toBe("");

		});

	});

});
