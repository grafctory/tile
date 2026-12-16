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
import { NotFound } from "@grafctory/http";
import type { Store as Backend, StoreObserver } from "@grafctory/keep";
import type { Template } from "@grafctory/qest/model";
import { createElement, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createLatch, resolveTarget } from "./index.core.js";
import { Store, useStore } from "./index.js";
import { useResource } from "./hooks/resource.js";


const entry = "https://example.com/resource";

const shape = {} as ResourceShape; // ;(cast) test mock: the fake store never reads the shape
const model = { label: {} } satisfies Template;

const resource = { id: entry, label: "resource" };

const University = shaped({ id: id(), name: required(string()) });
const Event = shaped({ id: id(), label: required(string()), university: optional(reference(University)) });
const Calendar = shaped({ id: id(), events: multiple(reference(Event)) });


/**
 * The Node process, reduced to unhandled rejection events: the package compiles without the Node type definitions.
 */
declare const process: {
	on(event: "unhandledRejection", listener: (reason: unknown) => void): void
	off(event: "unhandledRejection", listener: (reason: unknown) => void): void
};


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

describe("useResource()", () => {

	type Binding = ReturnType<typeof useResource<typeof shape, typeof model>>;


	/**
	 * Collects the rejections nobody handled, as the page would take them up.
	 */
	const unhandled = vi.fn<(reason: unknown) => void>();


	function mount(store: Backend, target: string = entry): () => Binding {

		const seen = vi.fn<(binding: Binding) => void>();

		function Probe() {

			const binding = useResource({ entry: target, shape, model });

			seen(binding);

			return createElement("output", {}, binding({
				blank: "blank",
				ready: ({ state }) => `ready ${JSON.stringify(state)}`,
				error: ({ state }) => `error ${state.status}`
			}));

		}

		act(() => render(createElement(Store, {
			factory: () => store,
			children: createElement(Probe, {})
		}), document.body));

		return () => seen.mock.lastCall![0]; // test harness: Probe has rendered at least once

	}

	function text(): string {
		return document.body.textContent ?? "";
	}

	async function settled(expected: string): Promise<void> {
		await vi.waitFor(() => expect(text()).toBe(expected));
	}

	/**
	 * Waits for the task to end, as an unhandled rejection is only detected then.
	 */
	async function drained(): Promise<void> {
		await new Promise(resolve => setTimeout(resolve));
	}


	beforeEach(async () => {
		process.on("unhandledRejection", unhandled);
	});

	afterEach(async () => {
		process.off("unhandledRejection", unhandled);
		unhandled.mockClear();
	});


	it("should throw outside a store context", async () => {
		expect(orphan(() => useResource({ entry, shape, model }))).toThrow("missing <Store> context");
	});

	describe("retrieval", () => {

		it("should be blank until the resource is retrieved", async () => {

			mount(backend({ lookup: () => new Promise(() => {}) }));

			expect(text()).toBe("blank");

		});

		it("should retrieve the resource from the shared store", async () => {

			const lookup = vi.fn(async () => resource);

			mount(backend({ lookup }));

			await settled(`ready ${JSON.stringify(resource)}`);

			expect(lookup).toHaveBeenCalledWith({ entry, shape, model }, expect.anything());

		});

		it("should resolve a relative identifier against the current location", async () => {

			vi.stubGlobal("location", { href: "https://example.com/page" });

			const lookup = vi.fn(async () => resource);

			mount(backend({ lookup }), "resource");

			await settled(`ready ${JSON.stringify(resource)}`);

			expect(lookup).toHaveBeenCalledWith({ entry, shape, model }, expect.anything());

		});

		it("should resolve reference options in the template against the current location", async () => {

			vi.stubGlobal("location", { href: "https://example.com/page" });

			const lookup = vi.fn(async () => resource);

			function Probe() {
				return createElement("output", {}, useResource({
					entry,
					shape: Calendar,
					model: { events: { label: {}, "?university": ["/universities/coimbra"] } }
				})({
					blank: "blank", ready: () => "ready", error: () => "error"
				}));
			}

			act(() => render(createElement(Store, {
				factory: () => backend({ lookup }),
				children: createElement(Probe, {})
			}), document.body));

			await settled("ready");

			expect(lookup).toHaveBeenCalledWith({
				entry,
				shape: Calendar,
				model: { events: { label: {}, "?university": ["https://example.com/universities/coimbra"] } }
			}, expect.anything());

		});

		it("should move to error on a missing resource", async () => {

			mount(backend({ lookup: async () => undefined }));

			await settled(`error ${NotFound}`);

		});

		it("should move to error on a failed retrieval, reporting it through the binding only", async () => {

			mount(backend({ lookup: async () => { throw { status: 503 }; } }));

			await settled("error 503");
			await drained();

			expect(unhandled).not.toHaveBeenCalled();

		});

		it("should keep the resource until another one is retrieved", async () => {

			const lookup = vi.fn().mockResolvedValueOnce(resource).mockReturnValue(new Promise(() => {}));
			const store = backend({ lookup });

			function Probe({ entry }: { readonly entry: string }) {
				return createElement("output", {}, useResource({ entry, shape, model })({
					blank: "blank",
					ready: ({ state }) => `ready ${JSON.stringify(state)}`,
					error: ({ state }) => `error ${state.status}`
				}));
			}

			function bind(entry: string): void {
				act(() => render(createElement(Store, {
					factory: () => store,
					children: createElement(Probe, { entry })
				}), document.body));
			}

			bind(entry);

			await settled(`ready ${JSON.stringify(resource)}`);

			bind("https://example.com/other");

			expect(lookup).toHaveBeenLastCalledWith({ entry: "https://example.com/other", shape, model }, expect.anything());
			expect(text()).toBe(`ready ${JSON.stringify(resource)}`);

		});

		it("should retrieve the resource again as the template changes, keeping it meanwhile", async () => {

			const lookup = vi.fn().mockResolvedValueOnce(resource).mockReturnValue(new Promise(() => {}));
			const store = backend({ lookup });

			function Probe({ model }: { readonly model: Template }) {
				return createElement("output", {}, useResource({ entry, shape, model })({
					blank: "blank",
					ready: ({ state }) => `ready ${JSON.stringify(state)}`,
					error: ({ state }) => `error ${state.status}`
				}));
			}

			function bind(model: Template): void {
				act(() => render(createElement(Store, {
					factory: () => store,
					children: createElement(Probe, { model })
				}), document.body));
			}

			bind(model);

			await settled(`ready ${JSON.stringify(resource)}`);

			const wider = { ...model, id: {} };

			bind(wider);

			expect(lookup).toHaveBeenLastCalledWith({ entry, shape, model: wider }, expect.anything());
			expect(text()).toBe(`ready ${JSON.stringify(resource)}`);

		});

		it("should compare templates by content, retrieving nothing for a copy", async () => {

			const lookup = vi.fn(async () => resource);
			const store = backend({ lookup });

			function Probe({ model }: { readonly model: Template }) {
				return createElement("output", {}, useResource({ entry, shape, model })({
					blank: "blank",
					ready: ({ state }) => `ready ${JSON.stringify(state)}`
				}));
			}

			function bind(model: Template): void {
				act(() => render(createElement(Store, {
					factory: () => store,
					children: createElement(Probe, { model })
				}), document.body));
			}

			bind({ label: {} });

			await settled(`ready ${JSON.stringify(resource)}`);

			bind({ label: {} });
			bind({ label: {} });

			await settled(`ready ${JSON.stringify(resource)}`);

			expect(lookup).toHaveBeenCalledTimes(1);

		});

	});

	describe("change tracking", () => {

		it("should observe changes to the bound resource only", async () => {

			const observe = vi.fn(() => () => {});

			mount(backend({ observe }));

			await settled(`ready ${JSON.stringify(resource)}`);

			expect(observe).toHaveBeenCalledWith(expect.any(Function), entry);

		});

		it("should retrieve the resource again as the store signals a change to it", async () => {

			const updated = { ...resource, label: "updated" };

			const lookup = vi.fn().mockResolvedValueOnce(resource).mockResolvedValue(updated);
			const observe = vi.fn((_observer: StoreObserver) => () => {});

			mount(backend({ lookup, observe }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await act(async () => observe.mock.calls.forEach(([observer]) => observer({ [entry]: true })));

			await settled(`ready ${JSON.stringify(updated)}`);

		});

		it("should keep the resource while it is retrieved again", async () => {

			const lookup = vi.fn().mockResolvedValueOnce(resource).mockReturnValue(new Promise(() => {}));
			const observe = vi.fn((_observer: StoreObserver) => () => {});

			mount(backend({ lookup, observe }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await act(async () => observe.mock.calls.forEach(([observer]) => observer({ [entry]: true })));

			expect(lookup).toHaveBeenCalledTimes(2);
			expect(text()).toBe(`ready ${JSON.stringify(resource)}`);

		});

		it("should move to error on a failed refresh, reporting it through the binding only", async () => {

			const lookup = vi.fn().mockResolvedValueOnce(resource).mockRejectedValue({ status: 503 });
			const observe = vi.fn((_observer: StoreObserver) => () => {});

			mount(backend({ lookup, observe }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await act(async () => observe.mock.calls.forEach(([observer]) => observer({ [entry]: true })));

			await settled("error 503");
			await drained();

			expect(unhandled).not.toHaveBeenCalled();

		});

		it("should stop observing the store as the component goes away", async () => {

			const detach = vi.fn();

			mount(backend({ observe: () => detach }));

			await settled(`ready ${JSON.stringify(resource)}`);

			act(() => render(null, document.body));

			expect(detach).toHaveBeenCalled();

		});

	});

	describe("update()", () => {

		it("should write the resource back to the store, resolving to its entry", async () => {

			const update = vi.fn(async () => entry);

			const binding = mount(backend({ update }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await expect(binding()({ ready: ({ update }) => update(resource) })).resolves.toBe(entry);

			expect(update).toHaveBeenCalledWith({ entry, shape, state: resource });

		});

		it("should reject on a missing resource, moving to error", async () => {

			const binding = mount(backend({ update: async () => undefined }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await expect(binding()({ ready: ({ update }) => update(resource) })).rejects.toMatchObject({ status: NotFound });

			await settled(`error ${NotFound}`);

		});

		it("should reject on a failed write, moving to error and leaving the failure to the caller", async () => {

			const binding = mount(backend({ update: async () => { throw { status: 422 }; } }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await expect(binding()({ ready: ({ update }) => update(resource) })).rejects.toMatchObject({ status: 422 });

			await settled("error 422");
			await drained();

			expect(unhandled).not.toHaveBeenCalled();

		});

	});

	describe("mutate()", () => {

		const patch = { label: "changed", comment: null };

		it("should write the change to the store, resolving to its entry", async () => {

			const mutate = vi.fn(async () => entry);

			const binding = mount(backend({ mutate }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await expect(binding()({ ready: ({ mutate }) => mutate(patch) })).resolves.toBe(entry);

			expect(mutate).toHaveBeenCalledWith({ entry, shape, state: patch });

		});

		it("should reject on a missing resource, moving to error", async () => {

			const binding = mount(backend({ mutate: async () => undefined }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await expect(binding()({ ready: ({ mutate }) => mutate(patch) })).rejects.toMatchObject({ status: NotFound });

			await settled(`error ${NotFound}`);

		});

		it("should reject on a failed write, moving to error and leaving the failure to the caller", async () => {

			const binding = mount(backend({ mutate: async () => { throw { status: 422 }; } }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await expect(binding()({ ready: ({ mutate }) => mutate(patch) })).rejects.toMatchObject({ status: 422 });

			await settled("error 422");
			await drained();

			expect(unhandled).not.toHaveBeenCalled();

		});

	});

	describe("delete()", () => {

		it("should remove the resource from the store, resolving to its parent collection", async () => {

			const remove = vi.fn(async () => entry);

			const binding = mount(backend({ delete: remove }));

			await settled(`ready ${JSON.stringify(resource)}`);

			const parent = await binding()({ ready: ({ delete: remove }) => remove() });

			expect(remove).toHaveBeenCalledWith({ entry, shape });
			expect(parent).toBe("https://example.com/");

		});

		it("should reject on a missing resource, moving to error", async () => {

			const binding = mount(backend({ delete: async () => undefined }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await expect(binding()({ ready: ({ delete: remove }) => remove() })).rejects.toMatchObject({ status: NotFound });

			await settled(`error ${NotFound}`);

		});

		it("should reject on a failed removal, moving to error and leaving the failure to the caller", async () => {

			const binding = mount(backend({ delete: async () => { throw { status: 409 }; } }));

			await settled(`ready ${JSON.stringify(resource)}`);

			await expect(binding()({ ready: ({ delete: remove }) => remove() })).rejects.toMatchObject({ status: 409 });

			await settled("error 409");
			await drained();

			expect(unhandled).not.toHaveBeenCalled();

		});

	});

	describe("reload()", () => {

		it("should retrieve the resource again, discarding the error", async () => {

			const lookup = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue(resource);

			const binding = mount(backend({ lookup }));

			await settled(`error ${NotFound}`);

			await binding()({ error: ({ reload }) => reload() });

			await settled(`ready ${JSON.stringify(resource)}`);

		});

		it("should keep the error while the resource is retrieved again", async () => {

			const lookup = vi.fn().mockResolvedValueOnce(undefined).mockReturnValue(new Promise(() => {}));

			const binding = mount(backend({ lookup }));

			await settled(`error ${NotFound}`);

			act(() => void binding()({ error: ({ reload }) => reload() }));

			expect(lookup).toHaveBeenCalledTimes(2);
			expect(text()).toBe(`error ${NotFound}`);

		});

		it("should reject on a failed retrieval, moving to error and leaving the failure to the caller", async () => {

			const lookup = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue({ status: 503 });

			const binding = mount(backend({ lookup }));

			await settled(`error ${NotFound}`);

			await expect(binding()({ error: ({ reload }) => reload() })).rejects.toMatchObject({ status: 503 });

			await settled("error 503");
			await drained();

			expect(unhandled).not.toHaveBeenCalled();

		});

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
