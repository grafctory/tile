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

/**
 * Shared collection tally.
 *
 * Binds a facet to a shared collection, so that it lists the values the items hold for an expression with the number
 * of items holding each, and narrows every lens over the collection to the items holding the values the reader picks.
 *
 * @module tally
 */

import type { ResourceShape } from "@grafctory/blue/resource";
import { getShapeBranches } from "@grafctory/blue/union";
import { effective, items, type Range } from "@grafctory/blue/value";
import { useModel } from "@grafctory/clay/model";
import { error, isArray, isNumber, isObject, isString, type Lazy, opt, type Optional } from "@grafctory/core";
import { ascending, by } from "@grafctory/core/order";
import { createRelay, type Option as Outcome, type Relay } from "@grafctory/core/relay";
import { equals, immutable } from "@grafctory/core/values";
import type { Problem } from "@grafctory/http/reject";
import {
	type Criteria,
	decodeProbe,
	type Expression,
	isOption,
	type Option,
	type Template
} from "@grafctory/qest/model";
import { createLatch, useEntry } from "../index.core.js";
import { useStore } from "../index.js";
import type { Collection, Collections } from "./collection.core.js";
import { createTally } from "./tally.core.js";


/**
 * Shared collection tally cases.
 */
export type TallyCases = {

	/**
	 * The options wait to be asked for, as the binding is not `eager` and no value is selected yet.
	 */
	readonly idle: {

		/**
		 * Starts retrieving the options, which the binding keeps up to date from then on, as one created `eager` does.
		 */
		load(): void

	}

	/**
	 * The options are being retrieved for the first time.
	 */
	readonly blank: void

	/**
	 * The options are retrieved; they stay on show while they are retrieved again under new criteria.
	 */
	readonly ready: {

		/**
		 * The options on show. Selected options come first, then the others. In each set, the values the other
		 * criteria let through lead by decreasing count, ties ordered by label for resources and by value for
		 * literals. The values left out follow with no items, in the same order, the option for unvalued items first.
		 *
		 * While `updating`, the options keep their current order and only their selection follows the values selected
		 * since, so that nothing moves under a reader acting on them. Once the options retrieved again arrive, the
		 * order catches up with the selection and the selected options lead the list again.
		 */
		readonly state: readonly TallyBucket[]

		/**
		 * Whether the options are being retrieved again under criteria or keywords changed since they were retrieved.
		 *
		 * It turns true as soon as the change is made, before any option moves, so that a facet can keep the reader
		 * from acting on options about to move. It turns false once the options retrieved again arrive.
		 */
		readonly updating: boolean

		/**
		 * The keywords the options on show are narrowed by.
		 */
		readonly keywords: string

		/**
		 * The index of the first option on show.
		 */
		readonly offset: number

		/**
		 * The number of options on show, or `0` where they are all shown.
		 */
		readonly limit: number

		/**
		 * Whether more options follow the ones on show.
		 */
		readonly more: boolean


		/**
		 * Narrows the options on show by keywords.
		 *
		 * @param keywords The keywords replacing the current ones; empty keywords show the options from the first one
		 *     again, while any other keywords leave the page on show standing where it was
		 */
		search(keywords: string): void

		/**
		 * Moves the options on show.
		 *
		 * @param offset The index of the first option on show; a negative index stands for the first option
		 */
		seek(offset: number): void

		/**
		 * Resizes the options on show.
		 *
		 * @param limit The number of options on show, or `0` to show them all; a negative number stands for `0`
		 */
		resize(limit: number): void

		/**
		 * Shows one more batch of options, as many as the binding was created to show; offered while more options
		 * follow, so that a facet closes the list with a trigger handed `load` for as long as it is offered:
		 *
		 * ```tsx
		 * {tally({ ready: ({ load }) => load && <button onClick={() => load()}>More</button> })}
		 * ```
		 */
		load?(): void

		/**
		 * Selects or deselects a value, narrowing the collection to the items holding any of the selected ones.
		 *
		 * @param value The value of the option, as {@link TallyBucket.value} states it
		 * @param selected Whether the value is to be selected
		 */
		select(value: Option, selected: boolean): void

		/**
		 * Deselects every value and shows the options as they stood when first retrieved, with no keywords and from the
		 * first one, leaving the other criteria narrowing the collection in place, as the other facets set them.
		 */
		clear(): void

	}

	/**
	 * The last retrieval failed.
	 */
	readonly error: {

		/**
		 * The problem describing the failure.
		 */
		readonly state: Problem

		/**
		 * Retrieves the options again.
		 *
		 * @returns A promise resolving once the options are retrieved; rejects with the {@link Problem} describing the
		 *     failure, if the retrieval fails again, the binding then staying in `error` with it
		 */
		reload(): Promise<void>

	}

}

/**
 * Collection tally bucket.
 */
export type TallyBucket = {

	/**
	 * Whether the value narrows the collection.
	 */
	readonly selected: boolean

	/**
	 * The value the items hold for the expression, as {@link TallyCases} `select` takes it: the literal itself, the
	 * identifier of the resource, or `null` for the items holding none of them, which a reader may select as well.
	 */
	readonly value: Option

	/**
	 * The name the value is shown by: the literal as text or the label of the resource. Absent only for `null`, which
	 * has no value behind it to supply a name, so the facet showing the tally has to name it itself.
	 */
	readonly label?: string

	/**
	 * The number of items holding the value, under the collection criteria other than the options' own.
	 */
	readonly count: number

}


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

/**
 * Binds a component to the tally of a shared collection.
 *
 * Retrieves through the store offered by the innermost enclosing {@link "index"!Store Store} context the values the
 * items hold for `expression` and the number of items holding each, twice: under no criteria, so that the list of
 * values stays stable as other facets narrow the collection, and under the collection criteria other than its own,
 * for the counts. Selected values lead the options, whatever the keywords and the page on show, and the options hold
 * still while they are retrieved again, so that nothing moves under a reader acting on them.
 *
 * The expression reaches either literals, shown, searched and ordered as they stand, or linked resources, shown,
 * searched and ordered by the label the caller names; choosing a target the shape admits as a facet is the caller's.
 *
 * Unless created `eager`, the binding waits in `idle` and retrieves nothing until asked for the options, sparing the
 * store the requests of a facet the reader never turns to. It waits only while no value is selected, as the facet then
 * has the selected values to show at once, and once asked it keeps the options up to date as an eager binding does.
 *
 * @typeParam S The shape describing the resource holding the collection
 * @typeParam P The property of the resource collecting the items
 *
 * @param collection The collection narrowed, as handed by {@link "collection"!useCollection useCollection}
 * @param expression The expression the options are values of, as a property path possibly behind a transform pipe, as
 *     in `university` or `year:released`, relative to the items of the collection
 * @param options The label of resource options, the number of options on show, all of them where omitted or zero, and
 *     whether the options are retrieved at once rather than as the facet showing them asks for them
 *
 * @returns A {@link Relay} over the {@link TallyCases} of the binding
 *
 * @throws {@link !Error Error} If called outside any {@link "index"!Store Store} context
 * @throws {@link !Error Error} If `expression` or `label` is malformed
 * @throws {@link !RangeError RangeError} If `expression` reaches no value, literals mixed with resources, nested
 *     resources, or linked resources with `label` omitted; or if `label` reaches anything but exactly one text
 */
export function useTally<S extends Lazy<ResourceShape>, P extends Collections<S>>(
	collection: Collection<S, P>,
	expression: Expression,
	{

		label,
		size,
		eager = false

	}: {

		/**
		 * The expression naming resource options, relative to the resources themselves, as in `name` or `lower:title`:
		 * exactly one text per resource, possibly localised, that options are shown, searched and ordered by; required
		 * where `expression` reaches linked resources, and ignored where it reaches literals.
		 */
		readonly label?: Expression

		/**
		 * The number of options on show, or `0` to show them all.
		 *
		 * @defaultValue 0
		 */
		readonly size?: number

		/**
		 * Whether the options are retrieved at once rather than waiting in `idle` until asked for. A binding that no
		 * facet shows needs them at once, since nothing else would ever ask for them on its behalf.
		 *
		 * @defaultValue false
		 */
		readonly eager?: boolean

	} = {}
): Relay<TallyCases> {

	const store = useStore();

	const { target: { entry, shape, field }, scope, query: criteria } = collection;

	const naming = resolveNaming(shape, field, expression, label);
	const text = naming ?? expression;

	const key: `?${Expression}` = `?${expression}`;

	const options = useModel(() => createTally({ size }), [entry, field, expression, size]);
	const latch = useModel(() => createLatch());

	const selected = values(criteria[key]);
	const others = Object.fromEntries(Object.entries(criteria).filter(([criterion]) => criterion !== key));

	const idle = !eager && !latch.tripped && selected.length === 0;

	const specs = {

		[`value=${expression}`]: {},
		...(naming ? { [`label=${naming}`]: {} } : {}),
		"count=count:": {},

		...(options.keywords ? { [`~${text}`]: options.keywords } : {}),

		"^count:": -1,
		[`^${text}`]: 2,
		...(selected.length > 0 ? { [`+${expression}`]: selected } : {})

	};

	const plain = { ...scope, ...specs };
	const narrowed = { ...others, ...scope, ...specs };

	const baseline = useBuckets(plain);
	const matching = useBuckets(narrowed);

	const unsettled = {
		blank: (): Outcome<TallyCases> => ({ blank: undefined }),
		error: ({ state }: { readonly state: Problem }): Outcome<TallyCases> => ({ error: { state, reload } })
	};

	return createRelay<TallyCases>(idle ? immutable({ idle: { load: () => void latch.trip() } })
		: baseline<Outcome<TallyCases>>({

			...unsettled,

			ready: ({ state: base }) => matching<Outcome<TallyCases>>({

				...unsettled,

				ready: ({ state: match }) => {

					const updating = !equals(base.slot, plain) || !equals(match.slot, narrowed);

					return ready(merge(base.rows, match.rows, updating ? match.selected : selected), updating);

				}

			})

		}));


	/**
	 * Binds the options on show the store holds under a set of criteria, retrieved batch by batch.
	 *
	 * @param slot The criteria and the bindings the options are retrieved under
	 */
	function useBuckets(slot: object) {

		return createRelay(useEntry({

			store,
			entry,
			model: { [field]: { ...slot, "@": options.offset, "#": options.limit } }, // the options on show
			idle,

			lookup: () => Promise
				.all(batches().map(batch => retrieve({ ...slot, ...batch })))
				.then(rows => rows.every(rows => rows !== undefined) ? {
					slot,
					selected,
					rows: rows.flat()
				} : undefined),

			modify: () => ({})

		}));

	}

	/**
	 * Slices the options on show into batches of the facet size, each retrieved by a request of its own, so no
	 * request outgrows the result set a store serves at once; the last one reaches one option past the options on
	 * show, to tell whether more follow.
	 */
	function batches(): readonly { readonly "@": number, readonly "#": number }[] {

		const step = size !== undefined && size > 0 ? size : options.limit;
		const count = options.limit > 0 ? Math.ceil(options.limit/step) : 0;

		return count === 0 ? [{ "@": options.offset, "#": 0 }] : Array.from({ length: count }, (_, index) => ({
			"@": options.offset+index*step,
			"#": Math.min(step, options.limit-index*step)+(index === count-1 ? 1 : 0)
		}));

	}

	/**
	 * Retrieves the options the store holds under a set of criteria and bindings.
	 *
	 * The generic shape and template accept any model: the options are typed by the signature instead.
	 *
	 * @param slot The criteria and the bindings the options are retrieved under, a batch of them included
	 */
	function retrieve(slot: object): Promise<Optional<readonly TallyBucket[]>> {

		const holder: Lazy<ResourceShape> = shape;
		const model: Template = { [field]: slot };

		return store.lookup({ entry, shape: holder, model })
			.then(match => opt(match, match => items(match, model).flatMap(row)));

	}

	/**
	 * Retrieves the options again under both sets of criteria, settling the ones that failed.
	 */
	function reload(): Promise<void> {
		return Promise.all([baseline, matching].map(binding =>
			binding({ error: ({ reload }) => reload() }) ?? Promise.resolve()
		)).then(() => {});
	}

	/**
	 * Lists the options on show, in the order {@link TallyCases} `ready` states for them, selected as the values
	 * currently selected. The options the other criteria leave out are taken from the retrieval under no criteria, and
	 * count no items.
	 *
	 * @param base The options retrieved under no criteria
	 * @param match The options retrieved under the collection criteria other than the tally's own
	 * @param leading The values whose options lead the list: the selected ones, or while the options are retrieved
	 *     again, the ones that were selected when the options on show were retrieved
	 *
	 * @returns Every option in that order, before the list is cut to the number of options on show
	 */
	function merge(
		base: readonly TallyBucket[],
		match: readonly TallyBucket[],
		leading: readonly Option[]
	): readonly TallyBucket[] {

		const tagged = (row: TallyBucket): TallyBucket => ({
			...row,
			selected: selected.some(value => equals(value, row.value))
		});

		const leads = ({ value }: TallyBucket) => leading.some(lead => equals(lead, value));
		const ranked = by(({ value, label }: TallyBucket) => naming ? label : value, ascending);

		const matched = match.map(tagged);
		const missing = base
			.filter(({ value }) => !match.some(row => equals(row.value, value)))
			.sort(ranked) // sorts the fresh array filter() returns, as toSorted() is beyond the ES2022 library
			.map(row => tagged({ ...row, count: 0 }));

		return [
			...matched.filter(leads),
			...missing.filter(leads),
			...matched.filter(bucket => !leads(bucket)),
			...missing.filter(bucket => !leads(bucket))
		];

	}

	function ready(buckets: readonly TallyBucket[], updating: boolean): Outcome<TallyCases> {
		const more = options.limit > 0 && buckets.length > options.limit;

		return immutable({
			ready: {

				state: options.limit > 0 ? buckets.slice(0, options.limit) : buckets,
				updating,

				keywords: options.keywords,
				offset: options.offset,
				limit: options.limit,
				more,

				search: (keywords: string) => void options.search(keywords),
				seek: (offset: number) => void options.seek(offset),
				resize: (limit: number) => void options.resize(limit),

				...(more ? { load: () => void options.load() } : {}),

				select: (value: Option, selected: boolean) => void select(value, selected),

				clear: () => {
					options.reset();
					void select(undefined, false);
				}

			}
		});
	}

	/**
	 * Revises the selected values.
	 *
	 * @param value The value to be selected or deselected, or `undefined` to deselect every value
	 * @param selection Whether `value` is to be selected
	 */
	function select(value: Optional<Option>, selection: boolean) {

		const revised = value === undefined ? [] : [
			...selected.filter(current => !equals(current, value)),
			...(selection ? [value] : [])
		];

		// ;(cast) computed keys widen to string

		return collection.filter({ [key]: revised.length > 0 ? revised : undefined } as Partial<Criteria>);

	}

}


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

/**
 * Reads the values a criterion selects.
 *
 * @param options The criterion selecting values, if any
 *
 * @returns The selected values, whether the criterion states one or many, and none for a localised option set
 */
function values(options: unknown): readonly Option[] {
	return isArray(options) ? options.filter(isOption) : isOption(options) ? [options] : [];
}

/**
 * Reads an option off a row retrieved for it.
 *
 * A row stating no value stands for the items holding none, since that is how a store hands over the group.
 *
 * @param item The row retrieved for an option
 *
 * @returns The option the row states, unselected and with a non-negative count; empty if the row states no option
 */
function row(item: unknown): readonly TallyBucket[] {

	const value = isObject(item) ? item.value ?? null : undefined;

	return isObject(item) && isOption(value) ? [{
		selected: false,
		value,
		...(value === null ? {} : { label: isString(item.label) ? item.label : String(value) }),
		count: isNumber(item.count) && item.count >= 0 ? item.count : 0
	}] : [];

}

/**
 * Resolves the expression naming resource options.
 *
 * Literal options need no such expression, as they are named by their own value.
 *
 * @param shape The shape describing the resource holding the collection
 * @param field The property of the resource collecting the items
 * @param expression The expression the options are values of, relative to the items
 * @param label The expression naming resource options, relative to the resources
 *
 * @returns The expression naming resource options relative to the items, or nothing where the options are literals
 *
 * @throws {@link !Error Error} If `expression` or `label` is malformed
 * @throws {@link !RangeError RangeError} If `expression` or `label` reaches no value a facet admits
 */
function resolveNaming(
	shape: Lazy<ResourceShape>,
	field: string,
	expression: Expression,
	label: Optional<Expression>
): Optional<Expression> {

	const literals = new Set(["boolean", "number", "string", "dictionary"]);

	const range = effective(shape, decodeProbe(`?${nest(field, expression)}`));
	const kinds = isString(range) ? [] : getShapeBranches(range.shape).map(({ kind }) => kind);

	return isString(range) ? illegal("expression", expression, range)
		: kinds.every(kind => literals.has(kind)) ? undefined
			: kinds.includes("resource") ? illegal("expression", expression, "nested resource values")
				: !kinds.every(kind => kind === "reference")
					? illegal("expression", expression, "mixed literal and reference values")
					: label === undefined ? illegal("expression", expression, "missing label for reference values")
						: nest(expression, checkLabel(range, label));

}

/**
 * Checks that a label names each resource with exactly one text.
 *
 * @param range The range of the resources named
 * @param label The expression naming the resources, relative to the resources themselves
 *
 * @returns `label`, once checked
 *
 * @throws {@link !Error Error} If `label` is malformed
 * @throws {@link !RangeError RangeError} If `label` reaches no value, more or less than one value, or no text
 */
function checkLabel(range: Range, label: Expression): Expression {

	// a single resource reached, so that the bounds stated are the label's own

	const reached = effective({ ...range, minCount: 1, maxCount: 1 }, decodeProbe(`?${label}`));

	return isString(reached) ? illegal("label", label, reached)
		: reached.minCount !== 1 ? illegal("label", label, "optional value")
			: reached.maxCount !== 1 ? illegal("label", label, "multiple values")
				: !getShapeBranches(reached.shape).every(({ kind }) => kind === "string" || kind === "dictionary")
					? illegal("label", label, "non-textual values")
					: label;

}

/**
 * Rebases an expression relative to the values of another one.
 *
 * Only the path of `outer` is kept, its transforms being dropped.
 *
 * @param outer The expression reaching the values `inner` is relative to
 * @param inner The expression to rebase
 *
 * @returns `inner`, reaching the same values from where `outer` starts
 */
function nest(outer: Expression, inner: Expression): Expression {

	const { path: head } = decodeProbe(`?${outer}`);
	const { pipe, path: tail } = decodeProbe(`?${inner}`);

	return `${pipe.map(transform => `${transform}:`).join("")}${[...head, ...tail].join(".")}`;

}

/**
 * Rejects an argument a tally cannot be built on.
 *
 * @typeParam T The type expected in place of the argument, so that the rejection fits any expression
 *
 * @param argument The name of the argument rejected
 * @param value The argument rejected
 * @param issue The reason for the rejection
 *
 * @returns Never, as it always throws
 *
 * @throws {@link !RangeError RangeError} Always, stating `argument`, `value` and `issue`
 */
function illegal<T>(argument: string, value: string, issue: string): T {
	return error(new RangeError(`illegal tally ${argument} <${value}>: ${issue}`));
}
