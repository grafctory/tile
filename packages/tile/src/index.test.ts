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


import { reference } from "@grafctory/blue/reference";
import { id, multiple, optional, required, resource as shaped, type ResourceShape } from "@grafctory/blue/resource";
import { string } from "@grafctory/blue/string";
import type { Store as Backend } from "@grafctory/keep";
import type { Template } from "@grafctory/qest/model";
import { createElement, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createLatch, resolveTarget } from "./index.core.js";
import { Store, useStore } from "./index.js";


const entry = "https://example.com/resource";

const shape = {} as ResourceShape; // ;(cast) test mock: the fake store never reads the shape
const model = { label: {} } satisfies Template;

const resource = { id: entry, label: "resource" };

const University = shaped({ id: id(), name: required(string()) });
const Event = shaped({ id: id(), label: required(string()), university: optional(reference(University)) });
const Calendar = shaped({ id: id(), events: multiple(reference(Event)) });


function backend(overrides: { readonly [K in keyof Backend]?: unknown }): Backend {
	return {
		lookup: async () => resource,
		observe: () => () => {},
		...overrides
	} as Backend; // ;(cast) test mock: only the members the hook calls are provided
}

function orphan(hook: () => unknown): () => void {

	function Probe() {

		hook();

		return null;

	}

	return () => act(() => render(createElement(Probe, {}), document.body));

}



afterEach(async () => {
	act(() => render(null, document.body));
	vi.unstubAllGlobals();
});


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

describe("useStore()", () => {

	function offered(store: Backend, locale?: readonly string[]): Backend {

		const seen = vi.fn<(store: Backend) => void>();

		function Probe() {

			seen(useStore());

			return null;

		}

		act(() => render(createElement(Store, {
			factory: () => store,
			locale,
			children: createElement(Probe, {})
		}), document.body));

		return seen.mock.lastCall![0]; // test harness: Probe has rendered at least once

	}


	it("should retrieve a store forwarding to the one offered by the enclosing context", async () => {

		const create = vi.fn(async () => entry);
		const request = { entry, shape, model, state: {} };

		await offered(backend({ create })).create(request as never); // ;(cast) test mock: the fake store reads nothing

		expect(create).toHaveBeenCalledWith(request);

	});

	it("should forward partial updates to the store offered by the enclosing context", async () => {

		const mutate = vi.fn(async () => entry);
		const request = { entry, shape, state: { label: "updated" } };

		await expect(offered(backend({ mutate })).mutate(request)).resolves.toBe(entry);

		expect(mutate).toHaveBeenCalledWith(request);

	});

	it("should retrieve under the reader's languages, their primary tags and the undetermined tag", async () => {

		vi.stubGlobal("navigator", { languages: ["it-IT", "en"] });

		const lookup = vi.fn(async () => resource);

		await offered(backend({ lookup })).lookup({ entry, shape, model });

		expect(lookup).toHaveBeenCalledWith({ entry, shape, model }, { locale: ["it-IT", "it", "en", "und"] });

	});

	it("should retrieve under the locale given to the context", async () => {

		const lookup = vi.fn(async () => resource);

		await offered(backend({ lookup }), ["fr"]).lookup({ entry, shape, model });

		expect(lookup).toHaveBeenCalledWith({ entry, shape, model }, { locale: ["fr"] });

	});

	it("should retrieve under the scope given by the caller, filling in the locale alone", async () => {

		const lookup = vi.fn(async () => resource);
		const store = offered(backend({ lookup }), ["fr"]);

		await store.lookup({ entry, shape, model }, { locale: ["de"] });
		await store.lookup({ entry, shape, model }, { limit: 5 });

		expect(lookup).toHaveBeenNthCalledWith(1, { entry, shape, model }, { locale: ["de"] });
		expect(lookup).toHaveBeenNthCalledWith(2, { entry, shape, model }, { locale: ["fr"], limit: 5 });

	});

	it("should throw outside a store context", async () => {
		expect(orphan(useStore)).toThrow("missing <Store> context");
	});

});

describe("resolveTarget()", () => {

	const university = "https://example.com/universities/coimbra";

	beforeEach(async () => {
		vi.stubGlobal("location", { href: "https://example.com/events/" });
	});


	describe("entry", () => {

		it("should resolve a relative identifier against the current location", async () => {
			expect(resolveTarget({ entry: "../calendar/", shape: Calendar, query: {} }).entry)
				.toBe("https://example.com/calendar/");
		});

		it("should keep an absolute identifier", async () => {
			expect(resolveTarget({ entry: "https://other.org/calendar/", shape: Calendar, query: {} }).entry)
				.toBe("https://other.org/calendar/");
		});

	});

	describe("template", () => {

		function resolved(query: object): object {
			return resolveTarget({ entry: "/calendar/", shape: Calendar, query }).query;
		}

		it("should resolve reference options in collection templates", async () => {
			expect(resolved({ events: { label: {}, "?university": ["/universities/coimbra"] } }))
				.toEqual({ events: { label: {}, "?university": [university] } });
		});

		it("should resolve reference options in projections", async () => {
			expect(resolved({ events: { "size=count:": {}, "?university": ["/universities/coimbra"] } }))
				.toEqual({ events: { "size=count:": {}, "?university": [university] } });
		});

	});

	describe("criteria", () => {

		function resolved(query: object): object {
			return resolveTarget({ entry: "/calendar/", shape: Calendar, field: "events", query }).query;
		}

		it.each(["?", "!", "+"])("should resolve reference options of %s criteria", async operator => {
			expect(resolved({ [`${operator}university`]: "/universities/coimbra" }))
				.toEqual({ [`${operator}university`]: university });
		});

		it("should resolve reference options in option sets, keeping null", async () => {
			expect(resolved({ "?university": ["/universities/coimbra", null] }))
				.toEqual({ "?university": [university, null] });
		});

		it("should resolve relative reference options against the current location", async () => {
			expect(resolved({ "?university": ["../universities/coimbra"] })).toEqual({ "?university": [university] });
		});

		it("should keep absolute reference options", async () => {
			expect(resolved({ "?university": ["https://other.org/universities/coimbra"] }))
				.toEqual({ "?university": ["https://other.org/universities/coimbra"] });
		});

		it("should keep options of expressions reaching literals", async () => {
			expect(resolved({ "?label": ["/universities/coimbra"], "?university.name": ["/coimbra"] }))
				.toEqual({ "?label": ["/universities/coimbra"], "?university.name": ["/coimbra"] });
		});

		it("should keep options of expressions reaching nothing", async () => {
			expect(resolved({ "?unknown": ["/universities/coimbra"] })).toEqual({ "?unknown": ["/universities/coimbra"] });
		});

		it("should keep the values of criteria other than option sets", async () => {
			expect(resolved({ "~label": "/universities", ">=label": "/2020" }))
				.toEqual({ "~label": "/universities", ">=label": "/2020" });
		});

	});

});

describe("createLatch()", () => {

	it("should start not tripped", async () => {
		expect(createLatch().tripped).toBe(false);
	});

	describe("trip()", () => {

		it("should trip the latch", async () => {
			expect(createLatch().trip().tripped).toBe(true);
		});

		it("should leave a tripped latch as it stands", async () => {

			const latch = createLatch().trip();

			expect(latch.trip()).toBe(latch);

		});

	});

});
