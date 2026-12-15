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
 * Location query state.
 *
 * Keeps the criteria a page is narrowed by in the browser location, so that they survive reloads, travel with links
 * and come back as the reader returns to the page through the history or a plain link to it.
 *
 * A catalogue page keeps the criteria of its collection in the location by handing them over as the collection query
 * it starts from, and writing them back as the reader changes them, with no wiring beyond the call site:
 *
 * ```tsx
 * const [query, setQuery] = useQuery();
 *
 * const courses = useCollection({ entry: "/courses/", shape: Course, query, onChange: setQuery });
 * ```
 *
 * @module query
 */

import { useRoute } from "@grafctory/clay/router";
import { isDefined, isString, type Optional } from "@grafctory/core";
import { type Criteria, decodeCriteria, encodeCriteria } from "@grafctory/qest/model";
import { useEffect, useState } from "preact/hooks";


/**
 * Binds a component to the criteria kept in the browser location.
 *
 * The criteria are read as the component mounts, from the first place holding them:
 *
 * - an explicit empty query, as when the page is reached through a link carrying a bare `?`, which asks for no criteria
 *   and so overrides the criteria the session holds for the history entry and for the route
 * - the location query, as when the page is reloaded, reached through a link carrying the criteria, or reached again
 *   through the history, whose entry for the page keeps the query last written there
 * - the criteria last written for the history entry in the session, as when the page is reached again through the
 *   history after its criteria were emptied, so the entry comes back as the reader left it
 * - the criteria last written for the route in the session, as when the page is reached through a plain link
 *
 * A link meant to show the whole collection, such as a total count linking to its catalogue, thus points to the route
 * with a bare `?`. The criteria it clears stay cleared for the rest of the session.
 *
 * Criteria are kept for each history entry only on browsers supporting the
 * [Navigation API](https://developer.mozilla.org/en-US/docs/Web/API/Navigation_API): elsewhere, an entry reached
 * again through the history with no query falls back to the criteria last written for the route.
 *
 * Writing the criteria replaces them in every place without adding a history entry or touching its state, so the
 * history keeps one entry per page however many times the reader narrows it. Writing the criteria never mounts the
 * component again, so its state survives the change: only a navigation to another query mounts it again, as
 * described by {@link @grafctory/clay!router.Routes Routes}. The component renders below a
 * {@link @grafctory/clay!router.Router Router}, which keeps charge of the location and the history.
 *
 * References in the criteria are handed over in absolute form, with relative ones resolved against the location. The
 * location keeps them root-relative where they share its origin, so that links carrying the criteria stay portable.
 *
 * @returns The criteria as they stand for this render, and a setter replacing them; empty criteria leave the location
 *     with no query, the path and the hash staying in place whatever the criteria written
 */
export function useQuery(): [Criteria, (criteria: Criteria) => void] {

	const keys = [globalThis.navigation?.currentEntry?.key, useRoute()].filter(key => isDefined(key)).map(key => `${key}#query`); // most specific first

	const [query, setQuery] = useState(read);

	useEffect(() => write(query), []); // the location records the criteria read as the component mounts

	return [query, update];


	function update(criteria: Criteria): void {

		write(criteria);
		setQuery(criteria);

	}

	function read(): Criteria {
		return !location.search && location.href.split("#")[0].includes("?") // a bare ? leaves location.search empty
			? {}
			: decode(location.search.substring(1))
			?? decode(keys.map(key => sessionStorage.getItem(key)).find(isString) ?? "") // empty criteria shadow the route too
			?? {};
	}

	function write(criteria: Criteria): void {

		const encoded = encodeCriteria(criteria, { base: location.href });

		history.replaceState(history.state, document.title,
			`${location.pathname}${encoded ? `?${encoded}` : ""}${location.hash}`
		);

		keys.forEach(key => sessionStorage.setItem(key, encoded)); // storage side effect, nothing to collect

	}

}


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

/**
 * Decodes criteria, tolerating their absence and malformed ones.
 *
 * @param encoded The encoded criteria
 *
 * @returns The criteria `encoded` states, or nothing if it is empty or malformed
 */
function decode(encoded: string): Optional<Criteria> {
	try {
		return encoded ? decodeCriteria(encoded, { base: location.href }) : undefined;
	} catch {
		return undefined; // a malformed query, as one edited by hand, is left to the places read after it
	}
}
