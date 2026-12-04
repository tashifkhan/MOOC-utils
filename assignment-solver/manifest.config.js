/**
 * Dynamic manifest generation for Chrome and Firefox
 * Generates different manifests based on browser target
 */

const FIREFOX_ADDON_ID = "mooc-utils@tashif.codes";

/**
 * Generate manifest based on browser target
 * @param {string} browser - "chrome" or "firefox"
 * @param {string} version - Extension version
 * @returns {object} Manifest object
 */
export function generateManifest(browser, version = "1.0.0") {
	const isFirefox = browser === "firefox";
	const isChrome = browser === "chrome";

	// Base manifest (common to both browsers)
	const baseManifest = {
		manifest_version: 3,
		name: "NPTEL Assignment Solver",
		version,
		description:
			"AI-powered assignment solver for NPTEL courses with any models.dev provider",

		permissions: ["activeTab", "tabs", "storage", "scripting"],

		host_permissions: [
			"<all_urls>",
			"https://*.nptel.ac.in/*",
			"https://*.swayam.gov.in/*",
			"https://*.swayam2.ac.in/*",
		],

		background: {},

		content_scripts: [
			{
				matches: [
					"https://*.nptel.ac.in/*",
					"https://nptel.ac.in/*",
					"https://*.swayam.gov.in/*",
					"https://swayam.gov.in/*",
					"https://*.swayam2.ac.in/*",
				],
				js: ["content.js"],
				run_at: "document_idle",
			},
		],

		content_security_policy: {
			extension_pages:
				"script-src 'self'; object-src 'self'; connect-src *",
		},

		icons: {
			16: "icons/icon16.png",
			48: "icons/icon48.png",
			128: "icons/icon128.png",
		},
	};

	// Browser-specific modifications
	if (isChrome) {
		// Chrome uses sidePanel API
		return {
			...baseManifest,
			permissions: [...baseManifest.permissions, "sidePanel"],
			side_panel: {
				default_path: "sidepanel.html",
			},
			action: {
				default_icon: {
					16: "icons/icon16.png",
					48: "icons/icon48.png",
					128: "icons/icon128.png",
				},
			},
			background: {
				...baseManifest.background,
				service_worker: "background.js",
			},
		};
	}

	if (isFirefox) {
		// Firefox uses sidebarAction
		return {
			...baseManifest,
			browser_specific_settings: {
				gecko: {
					id: FIREFOX_ADDON_ID,
					strict_min_version: "121.0",
				},
			},
			sidebar_action: {
				default_panel: "sidepanel.html",
				default_title: "NPTEL Assignment Solver",
				default_icon: {
					16: "icons/icon16.png",
					48: "icons/icon48.png",
				},
				open_at_install: true,
			},
			background: {
				...baseManifest.background,
				scripts: ["background.js"],
			},
		};
	}

	return baseManifest;
}

export default generateManifest;
