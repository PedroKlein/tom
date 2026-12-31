import { useCallback, useEffect, useState } from "react";

type Load<T> =
	| { readonly kind: "loading" }
	| { readonly kind: "ready"; readonly value: T }
	| { readonly kind: "failed"; readonly error: string };

function failed(error: unknown): { readonly kind: "failed"; readonly error: string } {
	return { kind: "failed", error: error instanceof Error ? error.message : String(error) };
}

export function useLoaded<K, T>(load: (key: K) => Promise<T>, key: K): readonly [Load<T>, () => void] {
	const [state, setState] = useState<Load<T>>({ kind: "loading" });

	useEffect(() => {
		let live = true;

		load(key).then(
			(value) => {
				if (live) {
					setState({ kind: "ready", value });
				}
			},
			(error: unknown) => {
				if (live) {
					setState(failed(error));
				}
			},
		);

		return () => {
			live = false;
		};
	}, [load, key]);

	const reload = useCallback(() => {
		load(key).then(
			(value) => {
				setState({ kind: "ready", value });
			},
			(error: unknown) => {
				setState(failed(error));
			},
		);
	}, [load, key]);

	return [state, reload];
}
