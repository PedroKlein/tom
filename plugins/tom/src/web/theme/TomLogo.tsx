import type { JSX } from "react";

export type TomLogoVariant = "lockup" | "app-icon" | "favicon";

export interface TomLogoProps {
	readonly variant?: TomLogoVariant;
	readonly label?: string;
}

/**
 * Locked Option A — Roseta & Onda brand mark.
 * Classical violao inlaid rosette crossed by a Copacabana / sound-wave arc.
 * Uses var(--tom-main) and var(--tom-on-main) so it adapts to Papel Polen and Jacaranda Night.
 */
export function TomLogo({ variant = "lockup", label = "Tom" }: TomLogoProps): JSX.Element {
	if (variant === "favicon") {
		return (
			<svg width="18" height="18" viewBox="0 0 36 36" fill="none" aria-hidden="true" data-tom-logo="favicon">
				<rect width="36" height="36" rx="9" fill="var(--tom-main)" />
				<circle cx="18" cy="18" r="9.5" stroke="var(--tom-on-main)" strokeWidth="2" />
				<path
					d="M6 21C10.8 15.2 15.2 15.2 18 18C20.8 20.8 25.2 20.8 30 15"
					stroke="var(--tom-on-main)"
					strokeWidth="2.6"
					strokeLinecap="round"
				/>
			</svg>
		);
	}

	if (variant === "app-icon") {
		return (
			<svg width="42" height="42" viewBox="0 0 36 36" fill="none" aria-hidden="true" data-tom-logo="app-icon">
				<rect width="36" height="36" rx="10" fill="var(--tom-main)" />
				<circle cx="18" cy="18" r="10.5" stroke="var(--tom-on-main)" strokeWidth="1.5" strokeDasharray="2.6 2.1" />
				<circle
					cx="18"
					cy="18"
					r="5.6"
					fill="var(--tom-on-main)"
					fillOpacity="0.16"
					stroke="var(--tom-on-main)"
					strokeWidth="1.6"
				/>
				<path
					d="M6 21C10.8 15.2 15.2 15.2 18 18C20.8 20.8 25.2 20.8 30 15"
					stroke="var(--tom-on-main)"
					strokeWidth="2.1"
					strokeLinecap="round"
				/>
			</svg>
		);
	}

	return (
		<span
			data-tom-logo="lockup"
			style={{
				display: "inline-flex",
				alignItems: "center",
				gap: "8px",
				fontFamily: "var(--tom-font-display)",
				fontSize: "18px",
				fontWeight: 700,
				letterSpacing: "-0.02em",
				color: "var(--tom-ink)",
			}}
		>
			<svg width="22" height="22" viewBox="0 0 36 36" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
				<rect width="36" height="36" rx="10" fill="var(--tom-main)" />
				<circle cx="18" cy="18" r="10.5" stroke="var(--tom-on-main)" strokeWidth="1.7" strokeDasharray="2.6 2.1" />
				<circle
					cx="18"
					cy="18"
					r="5.6"
					fill="var(--tom-on-main)"
					fillOpacity="0.16"
					stroke="var(--tom-on-main)"
					strokeWidth="1.7"
				/>
				<path
					d="M6 21C10.8 15.2 15.2 15.2 18 18C20.8 20.8 25.2 20.8 30 15"
					stroke="var(--tom-on-main)"
					strokeWidth="2.2"
					strokeLinecap="round"
				/>
			</svg>
			<span>{label}</span>
		</span>
	);
}
