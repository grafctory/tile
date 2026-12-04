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

import { dictionary } from "@grafctory/blue/dictionary";
import { number } from "@grafctory/blue/number";
import { reference } from "@grafctory/blue/reference";
import { id, multiple, optional, required, resource } from "@grafctory/blue/resource";
import { string, text } from "@grafctory/blue/string";
import { union } from "@grafctory/blue/union";
import { isNumber } from "@grafctory/core";
import type { Relay } from "@grafctory/core/relay";
import { immutable } from "@grafctory/core/values";
import type { Store as Backend } from "@grafctory/keep";
import type { Criteria, Option } from "@grafctory/qest/model";
import { createElement, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type Collection } from "./collection.core.js";
import { useCollection } from "./collection.js";
import { Store } from "../index.js";
import { createTally } from "./tally.core.js";
import { type TallyCases, useTally } from "./tally.js";


describe("createTally()", () => {

	describe("creation", () => {

		it("should start with no keywords from the first option, showing them all by default", async () => {

			const options = createTally();

			expect([options.keywords, options.offset, options.limit]).toEqual(["", 0, 0]);

		});

		it("should show as many options as given", async () => {
			expect(createTally({ size: 10 }).limit).toBe(10);
		});

	});

	describe("search()", () => {

		it("should narrow the options by keywords, leaving the page as it stands", async () => {

			const options = createTally().seek(20).search("item");

			expect([options.keywords, options.offset]).toEqual(["item", 20]);

		});

		it("should show the options from the first one again on empty keywords", async () => {

			const options = createTally().search("item").seek(20).search("");

			expect([options.keywords, options.offset]).toEqual(["", 0]);

		});

	});

	describe("seek()", () => {

		it("should move the options on show", async () => {
			expect(createTally().seek(20).offset).toBe(20);
		});

		it("should take a negative index for the first option", async () => {
			expect(createTally().seek(-5).offset).toBe(0);
		});

	});

	describe("resize()", () => {

		it("should resize the options on show", async () => {
			expect(createTally().resize(5).limit).toBe(5);
		});

		it("should take a negative number for all the options", async () => {
			expect(createTally({ size: 10 }).resize(-5).limit).toBe(0);
		});

	});

	describe("load()", () => {

		it("should show one more batch of options, as many as created to show", async () => {
			expect(createTally({ size: 10 }).load().load().limit).toBe(30);
		});

		it("should leave options shown all at once as they are", async () => {
			expect(createTally().load().limit).toBe(0);
		});

	});

	describe("reset()", () => {

		it("should show the options as they stood when created", async () => {

			const options = createTally({ size: 10 }).search("item").seek(20).resize(5).reset();

			expect([options.keywords, options.offset, options.limit]).toEqual(["", 0, 10]);

		});

	});

});


describe("useTally()", () => {

	const entry = "https://example.com/catalogue/";

	const Topic = resource({
		id: id(),
		name: required(string()),
		title: required(dictionary(text())),
		alias: optional(string()),
		tags: multiple(string()),
		rank: optional(number())
	});

	const Item = resource({
		id: id(),
		category: required(string()),
		year: optional(number()),
		keywords: multiple(string()),
		topic: optional(reference(Topic)),
		mixed: optional(union(string(), reference(Topic))),
		nested: optional(Topic)
	});

	const Catalogue = resource({ id: id(), members: multiple(reference(Item)) });

	type Members = { readonly members: { readonly [key: string]: unknown } };

	type Row = { readonly value: Option, readonly label?: string, readonly count: number };

	/**
	 * A row for the items holding no value, as a store hands it over: with no value at all, rather than a `null` one.
	 */
	type Unvalued = { readonly count: number };


	function backend(lookup: unknown, observe: unknown = () => () => {}): Backend {
		return { lookup, observe } as unknown as Backend; // ;(test stub) only the members called
	}

	/**
	 * A store answering the options retrieved under no criteria with `baseline`, and those retrieved under the `?region`
	 * criterion with `matching`, so that a test tells the two retrievals apart by what they hand over.
	 */
	function options(baseline: readonly (Row | Unvalued)[], matching: readonly (Row | Unvalued)[] = baseline) {
		return vi.fn(async ({ model }: { model: Members }) => immutable({
			id: entry,
			members: "?region" in model.members ? matching : baseline
		}));
	}

	function models(lookup: ReturnType<typeof options>) {
		return lookup.mock.calls.map(([{ model }]) => model);
	}

	function mount(store: Backend, { scope = {}, criteria = {}, expression = "category", label, size, eager = true }: {

		readonly scope?: Criteria
		readonly criteria?: Criteria

		readonly expression?: string
		readonly label?: string
		readonly size?: number
		readonly eager?: null | boolean // eager if omitted, null leaving it to the hook default

	} = {}): {

		collection: () => Collection<typeof Catalogue, "members">
		options: () => Relay<TallyCases>

	} {

		const collections = vi.fn<(collection: Collection<typeof Catalogue, "members">) => void>();
		const bindings = vi.fn<(options: Relay<TallyCases>) => void>();

		function Probe() {

			const collection = useCollection({ entry, shape: Catalogue, scope, query: criteria });

			collections(collection);
			bindings(useTally(collection, expression, {
				...(label ? { label } : {}),
				...(size ? { size } : {}),
				...(eager === null ? {} : { eager })
			}));

			return null;

		}

		act(() => render(createElement(Store, {
			factory: () => store,
			children: createElement(Probe, {})
		}), document.body));

		return {
			collection: () => collections.mock.lastCall![0], // test harness: Probe has rendered at least once
			options: () => bindings.mock.lastCall![0]
		};
	}

	async function ready(options: () => Relay<TallyCases>): Promise<void> {
		await vi.waitFor(() => expect(options()({ ready: () => true })).toBe(true));
	}


	afterEach(async () => {
		act(() => render(null, document.body));
	});


	describe("retrieval", () => {

		it("should retrieve the options under no criteria", async () => {

			const lookup = options([]);

			mount(backend(lookup), { criteria: { "?region": ["r1"] } });

			await vi.waitFor(() => expect(models(lookup)).toContainEqual({
				members: {
					"value=category": {}, "count=count:": {},
					"^count:": -1, "^category": 2,
					"@": 0, "#": 0
				}
			}));

		});

		it("should retrieve the options under the collection criteria other than their own", async () => {

			const lookup = options([]);

			mount(backend(lookup), { criteria: { "?region": ["r1"], "?category": ["c1"] } });

			await vi.waitFor(() => expect(models(lookup)).toContainEqual({
				members: {
					"?region": ["r1"],
					"value=category": {}, "count=count:": {},
					"^count:": -1, "^category": 2, "+category": ["c1"],
					"@": 0, "#": 0
				}
			}));

		});

		it("should retrieve the options only within the collection scope, with and without the other criteria", async () => {

			const lookup = options([]);

			mount(backend(lookup), { scope: { "?university": ["u1"] }, criteria: { "?region": ["r1"] } });

			await vi.waitFor(() => expect(models(lookup)).toEqual(expect.arrayContaining([
				{
					members: {
						"?university": ["u1"],
						"value=category": {}, "count=count:": {},
						"^count:": -1, "^category": 2,
						"@": 0, "#": 0
					}
				},
				{
					members: {
						"?region": ["r1"], "?university": ["u1"],
						"value=category": {}, "count=count:": {},
						"^count:": -1, "^category": 2,
						"@": 0, "#": 0
					}
				}
			])));

		});

		it("should keep the selected options on top", async () => {

			const lookup = options([]);

			mount(backend(lookup), { criteria: { "?category": ["c1", "c2"] } });

			await vi.waitFor(() => expect(models(lookup)).toContainEqual({
				members: expect.objectContaining({ "+category": ["c1", "c2"] })
			}));

		});

		it("should keep the selected resource options on top", async () => {

			const lookup = options([]);

			mount(backend(lookup), {
				criteria: { "?topic": ["https://example.com/t1"] },
				expression: "topic",
				label: "name"
			});

			await vi.waitFor(() => expect(models(lookup)).toContainEqual({
				members: expect.objectContaining({ "+topic": ["https://example.com/t1"] })
			}));

		});

		it("should retrieve resource options with their label, ordered by count and then by label", async () => {

			const lookup = options([]);

			mount(backend(lookup), { expression: "topic", label: "name" });

			await vi.waitFor(() => expect(models(lookup)).toContainEqual({
				members: {
					"value=topic": {}, "label=topic.name": {}, "count=count:": {},
					"^count:": -1, "^topic.name": 2,
					"@": 0, "#": 0
				}
			}));

		});

		it("should accept a localised label", async () => {

			const lookup = options([]);

			mount(backend(lookup), { expression: "topic", label: "title" });

			await vi.waitFor(() => expect(models(lookup)).toContainEqual({
				members: expect.objectContaining({ "label=topic.title": {}, "^topic.title": 2 })
			}));

		});

		it("should accept a label computed by a transform pipe", async () => {

			const lookup = options([]);
			const { options: binding } = mount(backend(lookup), { expression: "topic", label: "lower:name" });

			await ready(binding);

			act(() => binding()({ ready: ({ search }) => search("art") }));

			await vi.waitFor(() => expect(models(lookup).at(-1)).toMatchObject({
				members: { "label=lower:topic.name": {}, "^lower:topic.name": 2, "~lower:topic.name": "art" }
			}));

		});

		it("should accept literal options whatever the number of values each item holds", async () => {

			const lookup = options([]);

			mount(backend(lookup), { expression: "year" });
			mount(backend(lookup), { expression: "keywords" });
			mount(backend(lookup), { expression: "abs:year" });

			await vi.waitFor(() => expect(models(lookup)).toEqual(expect.arrayContaining([
				{ members: expect.objectContaining({ "value=year": {}, "^year": 2 }) },
				{ members: expect.objectContaining({ "value=keywords": {}, "^keywords": 2 }) },
				{ members: expect.objectContaining({ "value=abs:year": {}, "^abs:year": 2 }) }
			])));

		});

		it("should ignore the label of literal options, whatever it reaches", async () => {

			const lookup = options([]);

			mount(backend(lookup), { expression: "keywords", label: "unknown" });

			await vi.waitFor(() => expect(models(lookup)).toContainEqual({
				members: expect.objectContaining({ "value=keywords": {}, "^keywords": 2 })
			}));

		});

		it("should ignore the label of literal options", async () => {

			const lookup = options([]);

			mount(backend(lookup), { label: "name" });

			await vi.waitFor(() => expect(models(lookup)).toContainEqual({
				members: {
					"value=category": {}, "count=count:": {},
					"^count:": -1, "^category": 2,
					"@": 0, "#": 0
				}
			}));

		});

		it("should narrow the options by keywords matched against the expression", async () => {

			const lookup = options([]);
			const { options: binding } = mount(backend(lookup));

			await ready(binding);

			act(() => binding()({ ready: ({ search }) => search("art") }));

			await vi.waitFor(() => expect(models(lookup).at(-1)).toMatchObject({
				members: { "~category": "art" }
			}));

		});

		it("should narrow resource options by keywords matched against their label", async () => {

			const lookup = options([]);
			const { options: binding } = mount(backend(lookup), { expression: "topic", label: "name" });

			await ready(binding);

			act(() => binding()({ ready: ({ search }) => search("art") }));

			await vi.waitFor(() => expect(models(lookup).at(-1)).toMatchObject({
				members: { "~topic.name": "art" }
			}));

		});

		it("should retrieve one option past the page to tell whether more follow", async () => {

			const lookup = options([]);
			const { options: binding } = mount(backend(lookup), { size: 10 });

			await ready(binding);

			act(() => binding()({ ready: ({ seek }) => seek(20) }));

			await vi.waitFor(() => expect(models(lookup).at(-1)).toMatchObject({
				members: { "@": 20, "#": 11 }
			}));

		});

	});

	describe("state", () => {

		it("should list the selected options first, then the others, those the other criteria let through first", async () => {

			const { options: binding } = mount(backend(options(
				[{ value: "a", count: 9 }, { value: "b", count: 8 }, { value: "c", count: 7 }, {
					value: "d",
					count: 6
				}],
				[{ value: "b", count: 5 }, { value: "c", count: 2 }]
			)), { criteria: { "?region": ["r1"], "?category": ["a", "b"] } });

			await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state })).toEqual([
				{ value: "b", label: "b", count: 5, selected: true },
				{ value: "a", label: "a", count: 0, selected: true },
				{ value: "c", label: "c", count: 2, selected: false },
				{ value: "d", label: "d", count: 0, selected: false }
			]));

		});

		it("should order the literal options the other criteria leave out by value, the unvalued option first", async () => {

			const { options: binding } = mount(backend(options(
				[{ value: "d", count: 9 }, { value: "c", count: 8 }, { count: 7 }, {
					value: "a",
					count: 6
				}, { value: "b", count: 5 }],
				[{ value: "b", count: 3 }]
			)), { criteria: { "?region": ["r1"], "?category": ["d", "c"] } });

			await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state })).toEqual([
				{ value: "c", label: "c", count: 0, selected: true },
				{ value: "d", label: "d", count: 0, selected: true },
				{ value: "b", label: "b", count: 3, selected: false },
				{ value: null, count: 0, selected: false },
				{ value: "a", label: "a", count: 0, selected: false }
			]));

		});

		it("should order the resource options the other criteria leave out by label", async () => {

			const { options: binding } = mount(backend(options(
				[
					{ value: "https://example.com/t1", label: "Zoology", count: 9 },
					{ value: "https://example.com/t2", label: "Music", count: 7 },
					{ value: "https://example.com/t3", label: "Arts", count: 5 }
				],
				[]
			)), { criteria: { "?region": ["r1"] }, expression: "topic", label: "name" });

			await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state.map(({ label }) => label) })).toEqual([
				"Arts", "Music", "Zoology"
			]));

		});

		it("should name literal options as text", async () => {

			const { options: binding } = mount(backend(options([{ value: 2020, count: 3 }])), { expression: "year" });

			await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state })).toEqual([
				{ value: 2020, label: "2020", count: 3, selected: false }
			]));

		});

		it("should name resource options by their label", async () => {

			const { options: binding } = mount(backend(options([
				{ value: "https://example.com/t1", label: "Arts", count: 3 }
			])), { expression: "topic", label: "name" });

			await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state })).toEqual([
				{ value: "https://example.com/t1", label: "Arts", count: 3, selected: false }
			]));

		});

		it("should leave the option for the items holding no value unnamed", async () => {

			const { options: binding } = mount(backend(options([{ value: null, count: 3 }])));

			await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state })).toEqual([
				{ value: null, count: 3, selected: false }
			]));

		});

		it("should read a row stating no value as the option for the items holding no value", async () => {

			const { options: binding } = mount(backend(options([{ value: "a", count: 5 }, { count: 3 }])));

			await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state })).toEqual([
				{ value: "a", label: "a", count: 5, selected: false },
				{ value: null, count: 3, selected: false }
			]));

		});

		it("should tell whether more options follow the ones on show", async () => {

			const { options: binding } = mount(backend(options([
				{ value: "a", count: 3 }, { value: "b", count: 2 }, { value: "c", count: 1 }
			])), { size: 2 });

			await vi.waitFor(() => expect(binding()({ ready: ({ state, more }) => ({ state, more }) })).toEqual({
				state: [
					{ value: "a", label: "a", count: 3, selected: false },
					{ value: "b", label: "b", count: 2, selected: false }
				],
				more: true
			}));

		});

	});

	describe("load()", () => {

		it("should show one more batch of options", async () => {

			const lookup = options([{ value: "a", count: 3 }, { value: "b", count: 2 }, { value: "c", count: 1 }]);
			const { options: binding } = mount(backend(lookup), { size: 2 });

			await ready(binding);

			act(() => binding()({ ready: ({ load }) => load?.() }));

			await vi.waitFor(() => expect(models(lookup).slice(-2)).toMatchObject([
				{ members: { "@": 0, "#": 2 } },
				{ members: { "@": 2, "#": 3 } }
			]));

		});

		it("should retrieve each batch by a request of its own, so no request outgrows the batch size", async () => {

			const lookup = options([{ value: "a", count: 3 }, { value: "b", count: 2 }, { value: "c", count: 1 }]);
			const { options: binding } = mount(backend(lookup), { size: 2 });

			await ready(binding);

			act(() => binding()({ ready: ({ load }) => load?.() }));
			await vi.waitFor(() => expect(models(lookup).at(-1)).toMatchObject({ members: { "@": 2 } }));

			act(() => binding()({ ready: ({ load }) => load?.() }));
			await vi.waitFor(() => expect(models(lookup).at(-1)).toMatchObject({ members: { "@": 4 } }));

			expect(models(lookup).map(({ members }) => members["#"])).toSatisfy((limits: readonly unknown[]) =>
				limits.every(limit => isNumber(limit) && limit <= 3)
			);

		});

		it("should list the options of every batch retrieved, in order", async () => {

			const rows = [{ value: "a", count: 3 }, { value: "b", count: 2 }, { value: "c", count: 1 }];

			const lookup = vi.fn(async ({ model: { members } }: { model: Members }) => immutable({
				id: entry,
				members: isNumber(members["@"]) && isNumber(members["#"])
					? rows.slice(members["@"], members["@"]+members["#"])
					: rows
			}));

			const { options: binding } = mount(backend(lookup), { size: 2 });

			await ready(binding);

			act(() => binding()({ ready: ({ load }) => load?.() }));

			await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state.map(({ value }) => value) })).toEqual([
				"a", "b", "c"
			]));

		});

		it("should not be offered while no more options follow", async () => {

			const { options: binding } = mount(backend(options([{ value: "a", count: 3 }])), { size: 2 });

			await ready(binding);

			expect(binding()({ ready: ({ load }) => load })).toBeUndefined();

		});

	});

	describe("select()", () => {

		it("should narrow the collection to the items holding the selected values", async () => {

			const { collection, options: binding } = mount(backend(options([])), { criteria: { "?category": ["a"] } });

			await ready(binding);

			act(() => binding()({ ready: ({ select }) => select("b", true) }));

			await vi.waitFor(() => expect(collection().query).toEqual({ "?category": ["a", "b"] }));

		});

		it("should stop narrowing the collection once no value is selected", async () => {

			const { collection, options: binding } = mount(backend(options([])), {
				criteria: { "?region": ["r1"], "?category": ["a"] }
			});

			await ready(binding);

			act(() => binding()({ ready: ({ select }) => select("a", false) }));

			await vi.waitFor(() => expect(collection().query).toEqual({ "?region": ["r1"] }));

		});

	});

	describe("clear()", () => {

		it("should deselect every value and show the options from the start", async () => {

			const lookup = options([]);
			const { collection, options: binding } = mount(backend(lookup), {
				criteria: { "?region": ["r1"], "?category": ["a", "b"] },
				size: 10
			});

			await ready(binding);

			// each transition notifies its change in a microtask, so the next one starts from the state it produced

			await act(async () => binding()({ ready: ({ search }) => search("art") }));
			await act(async () => binding()({ ready: ({ seek }) => seek(20) }));
			await act(async () => binding()({ ready: ({ clear }) => clear() }));

			await vi.waitFor(() => expect(collection().query).toEqual({ "?region": ["r1"] }));
			await vi.waitFor(() => expect(binding()({
				ready: ({
					keywords,
					offset
				}) => [keywords, offset]
			})).toEqual(["", 0]));

		});

	});

	describe("updating", () => {

		const rows: readonly Row[] = [{ value: "a", count: 3 }, { value: "b", count: 2 }, { value: "c", count: 1 }];

		/**
		 * A store answering at once until held, and holding every later retrieval until opened, so that a test can
		 * catch the binding while its options are retrieved again, and then let them arrive.
		 */
		function gated() {

			const open = vi.fn<() => void>();
			const gate = new Promise<void>(resolve => open.mockImplementation(resolve));

			const answer = options(rows);
			const lookup = vi.fn((request: { model: Members }) => answer(request));

			return {
				lookup,
				hold: () => void lookup.mockImplementation(request => gate.then(() => answer(request))),
				open: () => act(open)
			};

		}

		function values(binding: () => Relay<TallyCases>) {
			return binding()({ ready: ({ state }) => state.map(({ value, selected }) => [value, selected]) });
		}

		function updating(binding: () => Relay<TallyCases>) {
			return binding()({ ready: ({ updating }) => updating });
		}

		it("should not be updating once the options are retrieved", async () => {

			const { options: binding } = mount(backend(options(rows)));

			await ready(binding);

			expect(updating(binding)).toBe(false);

		});

		it("should be updating while the options are retrieved again as a value is selected", async () => {

			const { lookup, hold } = gated();
			const { options: binding } = mount(backend(lookup));

			await ready(binding);

			hold();

			act(() => binding()({ ready: ({ select }) => select("c", true) }));

			await vi.waitFor(() => expect(updating(binding)).toBe(true));

		});

		it("should be updating while the options are retrieved again under the other criteria", async () => {

			const { lookup, hold } = gated();
			const { collection, options: binding } = mount(backend(lookup));

			await ready(binding);

			hold();

			act(() => void collection().filter({ "?region": ["r1"] }));

			await vi.waitFor(() => expect(updating(binding)).toBe(true));

		});

		it("should be updating while the options are retrieved again under new keywords", async () => {

			const { lookup, hold } = gated();
			const { options: binding } = mount(backend(lookup));

			await ready(binding);

			hold();

			act(() => binding()({ ready: ({ search }) => search("a") }));

			await vi.waitFor(() => expect(updating(binding)).toBe(true));

		});

		it("should keep the options in place while updating, ticking the value selected where it stands", async () => {

			const { lookup, hold } = gated();
			const { options: binding } = mount(backend(lookup));

			await ready(binding);

			hold();

			act(() => binding()({ ready: ({ select }) => select("c", true) }));

			await vi.waitFor(() => expect(updating(binding)).toBe(true));

			expect(values(binding)).toEqual([["a", false], ["b", false], ["c", true]]);

		});

		it("should keep the options in place while updating, unticking the value deselected where it stands", async () => {

			const { lookup, hold } = gated();
			const { options: binding } = mount(backend(lookup), { criteria: { "?category": ["b", "c"] } });

			await ready(binding);

			hold();

			act(() => binding()({ ready: ({ select }) => select("b", false) }));

			await vi.waitFor(() => expect(updating(binding)).toBe(true));

			expect(values(binding)).toEqual([["b", false], ["c", true], ["a", false]]);

		});

		it("should move the selected options on top as the options retrieved again arrive", async () => {

			const { lookup, hold, open } = gated();
			const { options: binding } = mount(backend(lookup));

			await ready(binding);

			hold();

			act(() => binding()({ ready: ({ select }) => select("c", true) }));

			await vi.waitFor(() => expect(updating(binding)).toBe(true));

			open();

			await vi.waitFor(() => expect(updating(binding)).toBe(false));

			expect(values(binding)).toEqual([["c", true], ["a", false], ["b", false]]);

		});

		it("should settle on the latest options as overlapping retrievals arrive out of order", async () => {

			const early = vi.fn<() => void>();
			const late = vi.fn<() => void>();

			const gates: { readonly [keywords: string]: Promise<void> } = {
				a: new Promise<void>(resolve => early.mockImplementation(resolve)),
				ab: new Promise<void>(resolve => late.mockImplementation(resolve))
			};

			const lookup = vi.fn(async ({ model }: { model: Members }) => {

				const keywords = model.members["~category"];

				await (typeof keywords === "string" ? gates[keywords] : undefined);

				return immutable({ id: entry, members: [{ value: keywords ?? "none", count: 1 }] });

			});

			const { options: binding } = mount(backend(lookup));

			await ready(binding);

			await act(async () => binding()({ ready: ({ search }) => search("a") }));
			await act(async () => binding()({ ready: ({ search }) => search("ab") }));

			act(late);

			await vi.waitFor(() => expect(values(binding)).toEqual([["ab", false]]));

			act(early);

			await vi.waitFor(() => expect(lookup.mock.settledResults.filter(({ type }) => type === "fulfilled")).toHaveLength(lookup.mock.calls.length));
			await act(async () => {});

			expect(updating(binding)).toBe(false);
			expect(values(binding)).toEqual([["ab", false]]);

		});

	});

	describe("idle", () => {

		it("should be idle, retrieving nothing and tracking no change, until asked for the options", async () => {

			const lookup = options([{ value: "a", count: 1 }]);
			const observe = vi.fn(() => () => {});

			const { options: binding } = mount(backend(lookup, observe), { eager: false });

			await act(async () => {}); // lets any retrieval due on mount start

			expect(binding()({ idle: () => "idle" })).toBe("idle");
			expect(lookup).not.toHaveBeenCalled();
			expect(observe).not.toHaveBeenCalled();

		});

		it("should be blank while the options asked for are retrieved for the first time", async () => {

			const lookup = vi.fn(() => new Promise(() => {}));
			const { options: binding } = mount(backend(lookup), { eager: false });

			act(() => binding()({ idle: ({ load }) => load() }));

			await vi.waitFor(() => expect(lookup).toHaveBeenCalled());

			expect(binding()({ blank: () => "blank" })).toBe("blank");

		});

		it("should retrieve the options as an eager binding does once asked for them", async () => {

			const lookup = options([{ value: "a", count: 1 }]);
			const { options: binding } = mount(backend(lookup), { eager: false });

			act(() => binding()({ idle: ({ load }) => load() }));

			await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state })).toEqual([
				{ value: "a", label: "a", count: 1, selected: false }
			]));

		});

		it("should stay retrieved as the criteria change once asked for the options", async () => {

			const lookup = options([{ value: "a", count: 1 }]);
			const { collection, options: binding } = mount(backend(lookup), { eager: false });

			act(() => binding()({ idle: ({ load }) => load() }));

			await ready(binding);

			act(() => void collection().filter({ "?region": ["r1"] }));

			await vi.waitFor(() => expect(models(lookup)).toContainEqual(expect.objectContaining({
				members: expect.objectContaining({ "?region": ["r1"] })
			})));

			expect(binding()({ idle: () => "idle" })).toBeUndefined();

		});

		it("should retrieve the options at once while a value is selected", async () => {

			const lookup = options([{ value: "a", count: 1 }]);
			const { options: binding } = mount(backend(lookup), { eager: false, criteria: { "?category": ["a"] } });

			await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state })).toEqual([
				{ value: "a", label: "a", count: 1, selected: true }
			]));

		});

		it("should retrieve the options as soon as a value is selected elsewhere", async () => {

			const lookup = options([{ value: "a", count: 1 }]);
			const { collection, options: binding } = mount(backend(lookup), { eager: false });

			act(() => void collection().filter({ "?category": ["a"] }));

			await ready(binding);

		});

		it("should be idle by default", async () => {

			const lookup = options([{ value: "a", count: 1 }]);
			const { options: binding } = mount(backend(lookup), { eager: null });

			await act(async () => {});

			expect(binding()({ idle: () => "idle" })).toBe("idle");
			expect(lookup).not.toHaveBeenCalled();

		});

		it("should leave the options of an eager binding retrieved at once", async () => {

			const lookup = options([{ value: "a", count: 1 }]);
			const { options: binding } = mount(backend(lookup), { eager: true });

			await ready(binding);

		});

	});

	it("should be blank until the options are first retrieved", async () => {

		const { options: binding } = mount(backend(vi.fn(() => new Promise(() => {}))));

		expect(binding()({ blank: "blank" })).toBe("blank");

	});

	it("should move to error on a failed retrieval, retrieving the options again on reload", async () => {

		const lookup = vi.fn().mockRejectedValue({ status: 503 });
		const { options: binding } = mount(backend(lookup));

		await vi.waitFor(() => expect(binding()({ error: ({ state }) => state.status })).toBe(503));

		lookup.mockImplementation(options([{ value: "a", count: 1 }]));

		await act(() => binding()({ error: ({ reload }) => reload() }));

		await vi.waitFor(() => expect(binding()({ ready: ({ state }) => state })).toEqual([
			{ value: "a", label: "a", count: 1, selected: false }
		]));

	});

	describe("validation", () => {

		const store = backend(options([]));

		it("should throw on a malformed expression", async () => {
			expect(() => mount(store, { expression: "category." })).toThrow("malformed");
		});

		it("should throw on an expression reaching no value", async () => {
			expect(() => mount(store, { expression: "unknown" })).toThrow(RangeError);
		});

		it("should throw on an expression reaching literals and resources alike", async () => {
			expect(() => mount(store, { expression: "mixed", label: "name" })).toThrow(RangeError);
		});

		it("should throw on an expression reaching nested resources", async () => {
			expect(() => mount(store, { expression: "nested", label: "name" })).toThrow(RangeError);
		});

		it("should throw on resource options with no label", async () => {
			expect(() => mount(store, { expression: "topic" })).toThrow(RangeError);
		});

		it("should throw on a malformed label", async () => {
			expect(() => mount(store, { expression: "topic", label: "name." })).toThrow("malformed");
		});

		it("should throw on a label reaching no value", async () => {
			expect(() => mount(store, { expression: "topic", label: "unknown" })).toThrow(RangeError);
		});

		it("should throw on a label possibly reaching no value", async () => {
			expect(() => mount(store, { expression: "topic", label: "alias" })).toThrow(RangeError);
		});

		it("should throw on a label computed by a transform pipe possibly reaching no value", async () => {
			expect(() => mount(store, { expression: "topic", label: "lower:alias" })).toThrow(RangeError);
		});

		it("should throw on a label reaching more than one value", async () => {
			expect(() => mount(store, { expression: "topic", label: "tags" })).toThrow(RangeError);
		});

		it("should throw on a label reaching a value other than text", async () => {
			expect(() => mount(store, { expression: "topic", label: "rank" })).toThrow(RangeError);
		});

	});

	it("should throw outside a store context", async () => {

		function Probe() {

			useTally(useCollection({ entry, shape: Catalogue }), "category");

			return null;

		}

		expect(() => act(() => render(createElement(Probe, {}), document.body))).toThrow("missing <Store> context");

	});

});
