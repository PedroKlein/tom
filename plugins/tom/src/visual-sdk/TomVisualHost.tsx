import type { JSX } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { LoopController, StemMixer } from "../audio/index.ts";
import type { MusicI18nPreferences } from "../i18n/index.ts";
import { attachVisualSdkHostBridge, createDirectVisualSdk, wrapVisualHtmlDocument } from "./client.ts";
import type { MicPitchSource, MidiInputSource } from "./hardware.ts";
import type {
	PinnedVisualSummary,
	PinVisualInput,
	VisualPinEntityKind,
	VisualPinStorage,
	VisualSdkMethod,
} from "./protocol.ts";

export interface TomVisualHostProps {
	readonly title: string;
	readonly html: string;
	readonly visualId?: string;
	readonly entityKind?: VisualPinEntityKind;
	readonly entityId?: string;
	readonly theme?: "light" | "dark" | "system";
	readonly height?: number | string;
	readonly mixer?: StemMixer;
	readonly loopController?: LoopController;
	readonly i18n?: MusicI18nPreferences;
	readonly midiSource?: MidiInputSource;
	readonly micSource?: MicPitchSource;
	readonly pinStorage?: VisualPinStorage;
	readonly onPin?: (input: PinVisualInput) => Promise<PinnedVisualSummary> | PinnedVisualSummary;
	readonly onSdkCall?: (method: VisualSdkMethod, params: unknown) => void;
	readonly bare?: boolean;
}

type PinState = "idle" | "saving" | "pinned" | "error";

function slugifyVisualId(title: string): string {
	const cleaned = title
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

	return cleaned.length > 0 ? cleaned : "custom-visual";
}

function pinLabelForState(state: PinState): string {
	switch (state) {
		case "saving":
			return "Pinning...";
		case "pinned":
			return "Pinned to Library";
		case "idle":
		case "error":
			return "Pin to Library";
	}
}

function readDocumentScriptNonce(): string | undefined {
	if (typeof document === "undefined") {
		return undefined;
	}

	const script = document.querySelector<HTMLScriptElement>("script[nonce]");
	const nonce = script?.nonce;

	return nonce !== undefined && nonce.length > 0 ? nonce : undefined;
}

export function TomVisualHost(props: TomVisualHostProps): JSX.Element {
	const {
		title,
		html,
		visualId,
		entityKind = "song",
		entityId = "default",
		theme = "light",
		height = 520,
		mixer,
		loopController,
		i18n,
		midiSource,
		micSource,
		pinStorage,
		onPin,
		onSdkCall,
		bare = false,
	} = props;

	const iframeRef = useRef<HTMLIFrameElement | null>(null);
	const [pinState, setPinState] = useState<PinState>("idle");
	const [pinError, setPinError] = useState<string | null>(null);

	const resolvedVisualId = visualId ?? slugifyVisualId(title);

	const srcDoc = useMemo(() => {
		const scriptNonce = readDocumentScriptNonce();

		return wrapVisualHtmlDocument(html, {
			title,
			theme,
			...(scriptNonce !== undefined ? { scriptNonce } : {}),
		});
	}, [html, theme, title]);

	const pinnedHtml = useMemo(
		() =>
			wrapVisualHtmlDocument(html, {
				title,
				theme,
			}),
		[html, theme, title],
	);

	const sdk = useMemo(
		() =>
			createDirectVisualSdk({
				...(mixer !== undefined ? { mixer } : {}),
				...(loopController !== undefined ? { loopController } : {}),
				...(i18n !== undefined ? { i18n } : {}),
				...(midiSource !== undefined ? { midiSource } : {}),
				...(micSource !== undefined ? { micSource } : {}),
				...(pinStorage !== undefined ? { pinStorage } : {}),
				...(onPin !== undefined ? { onPin } : {}),
				...(onSdkCall !== undefined ? { onSdkCall } : {}),
			}),
		[mixer, loopController, i18n, midiSource, micSource, pinStorage, onPin, onSdkCall],
	);

	useEffect(() => {
		const postTarget = {
			postMessage(message: unknown, targetOrigin = "*"): void {
				iframeRef.current?.contentWindow?.postMessage(message, targetOrigin);
			},
		};

		const detach = attachVisualSdkHostBridge(sdk, postTarget, window, {
			sourceFilter: (source) => iframeRef.current !== null && source === iframeRef.current.contentWindow,
		});

		return () => {
			detach();
			sdk.dispose();
		};
	}, [sdk]);

	const canPin = pinStorage !== undefined || onPin !== undefined;

	const handlePin = (): void => {
		if (!canPin || pinState === "saving") {
			return;
		}

		setPinState("saving");
		setPinError(null);

		void sdk
			.pinVisual({
				entityKind,
				entityId,
				visualId: resolvedVisualId,
				title,
				html: pinnedHtml,
			})
			.then(() => {
				setPinState("pinned");
			})
			.catch((error: unknown) => {
				setPinState("error");
				setPinError(error instanceof Error ? error.message : String(error));
			});
	};

	const pinButtonLabel = pinLabelForState(pinState);

	const frame = (
		<iframe
			ref={iframeRef}
			title={title}
			sandbox="allow-scripts"
			srcDoc={srcDoc}
			data-tom-visual-iframe="true"
			style={{
				width: "100%",
				height: typeof height === "number" ? `${String(height)}px` : height,
				border: "none",
				display: "block",
				background: "var(--tom-canvas)",
			}}
		/>
	);

	if (bare) {
		return frame;
	}

	return (
		<section className="tom-box" data-tom-visual-host="true" data-tom-visual-id={resolvedVisualId}>
			<header className="tom-box-head">
				<div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
					<span className="tom-display" style={{ fontWeight: 600, fontSize: "15px" }}>
						{title}
					</span>
					<span className="tom-tag main" data-tom-visual-sdk-badge="true">
						Tom Visual SDK
					</span>
				</div>

				{canPin ? (
					<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
						{pinError !== null ? (
							<span className="tom-tag bad" data-tom-visual-pin-error="true">
								{pinError}
							</span>
						) : null}
						<button
							type="button"
							className={pinState === "pinned" ? "tom-btn small" : "tom-btn small main"}
							data-tom-visual-pin-btn="true"
							data-tom-visual-pin-state={pinState}
							disabled={pinState === "saving"}
							onClick={handlePin}
						>
							{pinButtonLabel}
						</button>
					</div>
				) : null}
			</header>

			{frame}
		</section>
	);
}
