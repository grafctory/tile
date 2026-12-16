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

import { id, optional, required, resource } from "@grafctory/blue/resource";
import { string } from "@grafctory/blue/string";
import type { Delta } from "@grafctory/blue/value";
import type { Reference } from "@grafctory/qest/state";
import { describe, expectTypeOf, it } from "vitest";
import { useResource } from "./resource.js";


const Item = resource({ id: id(), label: required(string()), notes: optional(string()) });


describe("useResource()", () => {

	const binding = useResource({ entry: "/item", shape: Item, model: { label: {} } });

	describe("mutate()", () => {

		it("should take the partial update of the shape, resolving to a reference", async () => {
			binding({
				ready: ({ mutate }) => expectTypeOf(mutate).toEqualTypeOf<(state: Delta<typeof Item>) => Promise<Reference>>()
			});
		});

		it("should accept changes stating some members, whatever the template read", async () => {
			binding({ ready: ({ mutate }) => mutate({ notes: "changed" }) });
		});

		it("should accept clearing a member with null", async () => {
			binding({ ready: ({ mutate }) => mutate({ notes: null }) });
		});

		it("should reject changes stating members the shape doesn't declare", async () => {

			// @ts-expect-error unknown member
			binding({ ready: ({ mutate }) => mutate({ title: "changed" }) });

		});

		it("should reject changes typing members against their declaration", async () => {

			// @ts-expect-error wrong member type
			binding({ ready: ({ mutate }) => mutate({ label: 1 }) });

		});

	});

});
