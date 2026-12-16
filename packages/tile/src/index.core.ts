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
 * Store bindings.
 *
 * Lets the store hooks of this package move through the same states, whatever value they bind a component to. None of
 * it is offered to consumers, so the package can retune the bindings without a release note: the hooks built on them,
 * whether binding a resource or a collection, carry the behaviour documented for each of them.
 *
 * @module
 */

import type { ResourceShape } from "@grafctory/blue/resource";
import { getShapeBranches } from "@grafctory/blue/union";
import { effective, type Range } from "@grafctory/blue/value";
import { isArray, isIdentifier, isObject, isString, type Lazy, type Optional } from "@grafctory/core";
import type { Tag } from "@grafctory/core/language";
import type { Option } from "@grafctory/core/relay";
import { createState } from "@grafctory/core/state";
import { type IRI, isIRI, resolve } from "@grafctory/core/resource";
import { equals, immutable } from "@grafctory/core/values";
import { NotFound } from "@grafctory/http";
import { type Problem, toProblem } from "@grafctory/http/reject";
import type { Store, StoreClient } from "@grafctory/keep";
import { decodeProbe, isBinding, isSelector, type Probe } from "@grafctory/qest/model";
import type { Reference } from "@grafctory/qest/state";
import { useEffect, useState } from "preact/hooks";


/**
 * Lazy binding latch.
 *
 * Remembers that a lazy binding was asked for its value, so that it keeps retrieving it from then on.
 *
 * A transition returns a new latch and leaves this one unchanged, or returns this latch itself where nothing changes.
 */
export interface Latch {

	/**
	 * Whether the binding was asked for its value.
	 */
	readonly tripped: boolean


	/**
	 * Records that the binding was asked for its value.
	 *
	 * @returns A tripped latch, or this latch if already so
	 */
	trip(): this

}


/**
 * The operators of criteria testing values against option sets: matching, containment and sort focus.
 */
const Options: ReadonlySet<string> = new Set(["?", "!", "+"]);


/**
 * Resolves the references a binding is stated with against the current location.
 *
 * Settles in one place what resource and collection bindings accept in relative form, so that the store is only ever
 * handed absolute references, as it requires:
 *
 * - the identifier of the bound resource, absolute or relative to the current location
 * - the options of the matching, containment and focus criteria (`?`, `!` and `+`) in `query`, at any depth of a
 *   template, where the shape states that the expression they test reaches references alone
 *
 * Anything else is kept as it stands: options of expressions reaching literals or nothing at all, which are left for
 * the store to validate, and the values of criteria other than option sets, such as keywords and bounds.
 *
 * @param options The bound resource and the query it is retrieved with: a template over the resource, or the criteria
 *     narrowing the items of `field` where the collecting property is given
 *
 * @returns The absolute identifier of the bound resource, and `query` with its option references made absolute
 *
 * @throws {@link !RangeError RangeError} If `entry` is invalid, or relative while the location is not hierarchical
 */
export function resolveTarget<Q extends object>({

	entry,
	shape,
	field,
	query

}: {

	/**
	 * The identifier of the bound resource, either absolute or relative to the current location.
	 */
	readonly entry: IRI

	/**
	 * The shape describing the bound resource, possibly deferred to break definition cycles.
	 */
	readonly shape: Lazy<ResourceShape>

	/**
	 * The property collecting the items `query` narrows, where it states criteria rather than a template.
	 */
	readonly field?: string

	/**
	 * The template or the criteria the binding retrieves the resource with.
	 */
	readonly query: Q

}): { readonly entry: Reference, readonly query: Q } {

	const current = location.href;
	const scope = field === undefined ? shape : effective(shape, { target: field, pipe: [], path: [field] });

	return {
		entry: resolve(current, entry),
		query: isString(scope) ? query : walk(scope, query) as Q // ;(cast) only options are replaced, keeping Q's shape
	};


	/**
	 * Resolves the options a template or criteria state over the values of a scope.
	 */
	function walk(scope: Lazy<ResourceShape> | Range, value: object): object {
		return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, member(scope, key, nested)]));
	}

	/**
	 * Resolves the options a single template or criteria entry states.
	 */
	function member(scope: Lazy<ResourceShape> | Range, key: string, value: unknown): unknown {

		// a plain key names a property, retrieved as a binding to itself would be; anything else is left to the store

		const probe: Optional<Probe> = isIdentifier(key) ? { target: key, pipe: [], path: [key] }
			: isBinding(key) || isSelector(key) ? decodeProbe(key)
				: undefined;

		// keywords, bounds, ordering and pagination test no references, and atomic entries hold no criteria

		return probe === undefined ? value
			: Options.has(probe.target) ? matched(scope, probe, value)
				: isIdentifier(probe.target) && isObject(value) ? nested(scope, probe, value)
					: value;

	}

	function matched(scope: Lazy<ResourceShape> | Range, probe: Probe, value: unknown): unknown {

		const range = effective(scope, probe);

		return !isString(range) && references(range) ? options(value) : value;

	}

	function nested(scope: Lazy<ResourceShape> | Range, probe: Probe, value: object): object {

		const range = effective(scope, probe);

		return isString(range) ? value : walk(range, value);

	}

	function references(range: Range): boolean {

		const kinds = getShapeBranches(range.shape).map(({ kind }) => kind);

		return kinds.length > 0 && kinds.every(kind => kind === "reference");

	}

	function options(value: unknown): unknown {
		return isArray(value) ? value.map(option) : option(value);
	}

	function option(value: unknown): unknown {
		return isString(value) && isIRI(value, "relative") ? resolve(current, value) : value;
	}

}


/**
 * Binds a component to a value retrieved from a store.
 *
 * Tracks the changes the store signals to a resource, so that resource and collection bindings move through the same
 * states, from the first retrieval through the value on show to the failure of an exchange.
 *
 * @param options The store and the resource whose changes are tracked, the model narrowing the value, how the value
 *     is retrieved, and the modifications offered while it is `ready`. A modification settles its exchange through the
 *     function it is handed, so that a failure moves the binding to `error`. The value is retrieved again whenever the
 *     store, the resource or the model change, and an earlier retrieval answering late never replaces the value a later
 *     one returned. The retrieval is handed the `ready` state on show, so that it may extend that state rather than
 *     retrieve it all again. The whole value is retrieved instead as the store signals a change or the binding is
 *     reloaded, so that no part of the value on show is left out of date. While `idle`, the binding stays `blank`,
 *     neither retrieving the value nor tracking its changes until `idle` is lifted
 *
 * @returns The current state of the binding
 */
export function useEntry<V, W extends object>({

	store,
	entry,
	model,
	idle = false,

	lookup,
	modify

}: {

	readonly store: Store
	readonly entry: Reference
	readonly model: object
	readonly idle?: boolean

	lookup(shown?: { readonly state: V } & W): Promise<Optional<V>>

	modify(settle: <R>(outcome: Promise<Optional<R>>, status?: number) => Promise<R>): W

}): Option<{

	readonly blank: void
	readonly ready: { readonly state: V } & W
	readonly error: { readonly state: Problem, reload(): Promise<void> }

}> {

	const [option, setOption] = useState<ReturnType<typeof useEntry<V, W>>>({ blank: undefined });

	// the model is compared by content: a copy stating the same keeps the model held, and retrieves nothing

	const [held, setHeld] = useState(model);
	const current = equals(held, model) ? held : model;

	if ( current !== held ) {
		setHeld(current);
	}


	useEffect(() => {

		if ( idle ) {

			return undefined;

		} else {

			const retrieval = new AbortController();

			void track(retrieval.signal, option.ready);

			const forget = store.observe(() => void track(retrieval.signal), entry);

			return () => {
				retrieval.abort();
				forget();
			};

		}

	}, [store, entry, current, idle]);


	return option;


	function reload(): Promise<void> {
		return settle(lookup()).then(ready);
	}

	/**
	 * Retrieves the value for no caller, leaving failures to `error` and only unforeseen ones to the page.
	 *
	 * @param signal Aborted as the store, the resource or the model change, so that a superseded retrieval settling
	 *     late never replaces the value that a later retrieval of the same binding has already returned
	 * @param shown The `ready` state the retrieval may extend
	 */
	function track(signal: AbortSignal, shown?: { readonly state: V } & W): Promise<void> {

		const outcome = lookup(shown);
		const apply = () => signal.aborted ? undefined : settle(outcome).then(ready, () => {});

		return outcome.then(apply, apply);

	}

	function ready(state: V): void {
		setOption(immutable({ ready: { state, ...modify(settle) } }));
	}


	/**
	 * Moves the binding to `error` if an exchange fails or yields nothing, rejecting with the same problem.
	 *
	 * @param outcome The pending exchange
	 * @param status The status of the problem an exchange yielding nothing is rejected with
	 */
	function settle<R>(outcome: Promise<Optional<R>>, status: number = NotFound): Promise<R> {
		return outcome
			.then(value => value ?? Promise.reject(toProblem({ status })))
			.catch(issue => {

				const error = toProblem(issue);

				setOption(immutable({ error: { state: error, reload } }));

				return Promise.reject(error);

			});
	}

}

/**
 * Creates a lazy binding latch.
 *
 * @returns An immutable {@link Latch}, not tripped yet
 */
export function createLatch(): Latch {
	return createState<Latch>({

		tripped: false,

		trip() {
			return { tripped: true };
		}

	});
}


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

/**
 * Lists the languages localised content is retrieved in for a reader.
 *
 * The store matches language tags exactly, so each tag the reader prefers is followed by its primary language, which
 * lets a reader asking for `en-US` see content tagged `en`. The undetermined `und` tag closes the list, so that values
 * stated in no particular language are shown to every reader once no preferred language is found.
 *
 * @param languages The language tags the reader prefers, most preferred first
 *
 * @returns The tags localised content is retrieved in, most preferred first and each listed once
 */
export function toLocale(languages: readonly Tag[]): readonly Tag[] {
	return [...new Set([...languages.flatMap(tag => [tag, tag.replace(/-.*$/, "")]), "und"])];
}

/**
 * Retrieves localised content from a store in a given language priority.
 *
 * @param store The store retrieved from
 * @param locale The language priority applied to every retrieval stating none of its own
 *
 * @returns A store forwarding every operation to `store`, retrieving under `locale` unless a retrieval states its own
 */
export function localise(store: Store, locale: readonly Tag[]): Store {

	return immutable({

		...client(store),

		observe: (observer, resources) => store.observe(observer, resources),
		execute: task => store.execute(target => task(client(target))),
		close: () => store.close()

	} satisfies Store);


	function client(target: StoreClient): StoreClient {
		return immutable({

			lookup: (request, scope) => target.lookup(request, { locale, ...scope }),

			create: request => target.create(request),
			update: request => target.update(request),
			mutate: request => target.mutate(request),
			delete: request => target.delete(request),
			insert: request => target.insert(request),
			remove: request => target.remove(request)

		} satisfies StoreClient);
	}

}
