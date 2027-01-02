import { test, expect, type BrowserContext, type Locator, type Page, type TestInfo } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  const button = page.getByRole("button", { name: "Enter development workspace" });
  await expect(button).toBeEnabled();
  const response = page.waitForResponse((value) => value.url().includes("/api/auth/dev-login") && value.request().method() === "POST", { timeout: 30_000 });
  await button.click();
  expect((await response).ok()).toBeTruthy();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
}

async function snapshot(page: Page, info: TestInfo, name: string, fullPage = true) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage });
  await info.attach(name, { path, contentType: "image/png" });
}

async function pictureFixture(page: Page) {
  return Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 400; canvas.height = 200;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#091533"; ctx.fillRect(0, 0, 200, 200);
    ctx.fillStyle = "#0faced"; ctx.fillRect(200, 0, 200, 200);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }), "base64");
}

async function readableText(target: Locator) {
  const result = await target.evaluate((element) => {
    const rgba = (value: string) => {
      if (!value.startsWith("rgb")) throw new Error(`Expected a computed RGB color, received ${value}`);
      const values = value.match(/[\d.]+/g)!.map(Number);
      return [values[0]!, values[1]!, values[2]!, values[3] ?? 1];
    };
    let background = [0, 0, 0, 0];
    for (let node: Element | null = element; node && background[3]! < 1; node = node.parentElement) {
      const layer = rgba(getComputedStyle(node).backgroundColor), alpha = background[3]! + layer[3]! * (1 - background[3]!);
      if (alpha) background = [0, 1, 2].map((index) => (background[index]! * background[3]! + layer[index]! * layer[3]! * (1 - background[3]!)) / alpha).concat(alpha);
    }
    if (background[3]! < 1) throw new Error("No opaque ancestor background found for contrast measurement");
    const color = rgba(getComputedStyle(element).color);
    const foreground = [0, 1, 2].map((index) => color[index]! * color[3]! + background[index]! * (1 - color[3]!));
    const luminance = (rgb: number[]) => rgb.slice(0, 3).map((value) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
    const a = luminance(foreground), b = luminance(background);
    return { foreground, background, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
  });
  expect(result.ratio, `Computed text contrast: ${JSON.stringify(result)}`).toBeGreaterThanOrEqual(4.5);
}

async function brandFonts(page: Page) {
  const loaded = await page.evaluate(async () => {
    const families = ["MDW Montserrat", "MDW Roboto", "MDW JetBrains Mono"];
    await Promise.all(families.map((family) => document.fonts.load(`16px "${family}"`)));
    await document.fonts.ready;
    return families.map((family) => ({ family, loaded: [...document.fonts].some((face) => face.family.replaceAll('"', "") === family && face.status === "loaded") }));
  });
  expect(loaded.every((face) => face.loaded), JSON.stringify(loaded)).toBeTruthy();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-family", /MDW Montserrat/);
  await expect(page.locator("body")).toHaveCSS("font-family", /MDW Roboto/);
}

async function selectSettings(page: Page, id: string, label: string) {
  const mobile = page.getByRole("combobox", { name: "Settings section", exact: true });
  if (await mobile.isVisible()) await mobile.selectOption(id);
  else await page.locator(".sidebar").getByRole("navigation", { name: "Settings sections", exact: true }).getByRole("link", { name: label, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#${id}$`));
  await expect(page.locator(`#${id}`)).toBeVisible();
  const visiblePanels = page.locator("[data-settings-panel]:visible");
  await expect(visiblePanels).toHaveCount(1);
  await expect(visiblePanels).toHaveAttribute("data-settings-panel", id);
}

async function legalContents(page: Page, mobile: boolean, privacy: boolean) {
  const details = page.locator(".legal-mobile-contents");
  const rail = page.locator(".legal-sidebar");
  if (mobile) {
    await expect(rail).toBeHidden();
    await details.locator("summary").click();
    await expect(details).toHaveAttribute("open", "");
  } else {
    await expect(rail).toBeVisible();
    await expect(details).toBeHidden();
  }
  const contents = (mobile ? details : rail).getByRole("navigation", { name: "On this page", exact: true });
  await expect(contents.getByRole("link")).toHaveCount(7);
  const id = privacy ? "choices" : "accounts";
  await contents.locator(`a[href='#${id}']`).click();
  await expect(page).toHaveURL(new RegExp(`#${id}$`));
  const section = page.locator(`.legal-prose section#${id}`);
  await expect(section.getByRole("heading")).toBeInViewport();
  await expect(section.locator("p").first()).toBeInViewport();
  const heading = await section.getByRole("heading").boundingBox();
  const header = await page.locator(".public-site-header").boundingBox();
  expect(heading && header && heading.y >= Math.max(0, header.y + header.height) - 1).toBeTruthy();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();
}

async function blockExternalTraffic(context: BrowserContext) {
  // Intercept network traffic only; pausing local blob decoding races Strict Mode URL cleanup.
  await context.route(/^https?:\/\//, (route) => {
    const url = new URL(route.request().url());
    return ["localhost", "127.0.0.1"].includes(url.hostname) ? route.continue() : route.abort();
  });
}

test.beforeEach(async ({ context }) => { await blockExternalTraffic(context); });

test("anonymous pages and production login stay protected", async ({ page, request }, info) => {
  expect((await request.get("/api/trpc/settings.get")).status()).toBe(401);
  expect((await request.get("/channel")).status()).toBe(404);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  const footer = page.getByRole("contentinfo");
  await expect(page.getByText("by MrDemonWolf, Inc.", { exact: true })).toBeVisible();
  await expect(page.locator('meta[name="publisher"]')).toHaveAttribute("content", "MrDemonWolf, Inc.");
  await expect(footer.getByText(`Community Bot · © ${new Date().getUTCFullYear()} MrDemonWolf, Inc.`, { exact: true })).toBeVisible();
  await expect(footer.getByRole("link", { name: "MrDemonWolf, Inc.", exact: true })).toHaveAttribute("href", "https://www.mrdemonwolf.com");
  const revision = process.env.E2E_EXPECTED_REVISION;
  expect(revision).toMatch(/^[0-9a-f]{40}$/);
  await expect(footer.getByRole("link", { name: /^Build [0-9a-f]{7}$/ })).toHaveAttribute("href", `https://github.com/MrDemonWolf/community-bot/commit/${revision}`);
  const notice = page.getByRole("region", { name: "Cookies and browser storage", exact: true });
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Got it", exact: true }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  const cookieInformation = footer.getByRole("button", { name: "Cookie information", exact: true });
  await expect(cookieInformation).toBeEnabled();
  await expect(cookieInformation).toHaveAttribute("aria-expanded", "false");
  await expect(notice).toHaveCount(0);
  await cookieInformation.click();
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Got it", exact: true }).click();
  await footer.getByRole("link", { name: "Privacy Policy", exact: true }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { name: "Privacy Policy", exact: true })).toBeVisible();
  await footer.getByRole("link", { name: "Terms of Service", exact: true }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole("heading", { name: "Terms of Service", exact: true })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Changelog", exact: true })).toHaveAttribute("href", `https://github.com/MrDemonWolf/community-bot/blob/${revision}/CHANGELOG.md`);
  await snapshot(page, info, "public-terms-and-footer");
  const production = process.env.E2E_PRODUCTION_URL ?? "http://localhost:3006";
  expect((await request.post(production + "/api/auth/dev-login", { headers: { Origin: production }, data: {} })).status()).toBe(404);
  const html = await (await request.get(production + "/login")).text();
  expect(html).not.toContain("Enter development workspace");
  expect(html).toContain(`https://github.com/MrDemonWolf/community-bot/commit/${revision}`);
});

test("creator completes setup, saves private configuration and controls features", async ({ page, context, request }, info) => {
  const runtimeErrors: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("400 (Bad Request)") && !message.text().includes("ERR_INTERNET_DISCONNECTED")) runtimeErrors.push(message.text());
  });
  await login(page);
  const desktopNav = page.getByRole("navigation", { name: "Main navigation", exact: true });
  await expect(desktopNav).toBeVisible();
  await expect(page.locator(".mobile-tabs")).toBeHidden();
  await expect(page.locator(".connection-card .status")).toHaveText(["Setup needed", "Setup needed"]);
  await expect(page.getByLabel("Bot display name")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save Discord credentials" })).toHaveCount(0);
  await expect(desktopNav.getByRole("link", { name: "Public channel", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Review redemptions" }).click();
  await page.getByRole("button", { name: "Enable reward connection" }).click();
  await expect(page.getByRole("link", { name: "Set up Twitch" })).toHaveAttribute("href", "/dashboard/settings#twitch-connection");
  await expect(page.getByRole("link", { name: "Authorize rewards on Twitch" })).toHaveCount(0);
  await expect(page.locator('input[name="title"]')).toBeDisabled();
  await page.getByRole("button", { name: "Disable reward connection" }).click();
  await expect(page.getByText("Connection disabled", { exact: true })).toBeVisible();
  await desktopNav.getByRole("link", { name: "Guided setup" }).click();
  await expect(page.getByRole("heading", { name: "One step at a time." })).toBeVisible();
  const nameSource = page.getByLabel("Bot name source");
  await expect(nameSource).toHaveValue("auto");
  await expect(page.getByLabel("Bot display name")).toHaveCount(0);
  await nameSource.selectOption("custom");
  await page.getByLabel("Bot display name").fill("WolfAide E2E");
  await page.getByLabel("Command prefix").fill("bad x");
  await page.getByRole("button", { name: "Save and continue to Discord" }).click();
  const preferenceError = page.locator("form").filter({ has: page.getByLabel("Command prefix") }).getByRole("alert");
  await expect(preferenceError).toContainText("Use 1–5 characters with no spaces.");
  await expect(preferenceError).not.toContainText("invalid_format");
  await expect(page.getByLabel("Command prefix")).toBeFocused();
  await expect(page.getByLabel("Command prefix")).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Command prefix").fill("!");
  await expect(preferenceError).toHaveCount(0);
  await page.getByLabel("Public channel description").fill("A disposable community fixture.");
  await page.getByRole("button", { name: "Save and continue to Discord" }).click();
  await expect(page.getByRole("heading", { name: "Bring your Discord bot" })).toBeVisible();
  await expect(page.locator(".steps")).toBeFocused();
  await page.getByRole("button", { name: "← Back", exact: true }).click();
  await expect(nameSource).toHaveValue("custom");
  await expect(page.getByLabel("Bot display name")).toHaveValue("WolfAide E2E");
  await expect(page.getByLabel("Public channel description")).toHaveValue("A disposable community fixture.");
  await page.getByRole("button", { name: "Save and continue to Discord" }).click();
  const customizePresence = page.getByText("Customize Discord presence", { exact: true });
  await expect(page.getByRole("button", { name: "Save Discord presence" })).toBeHidden();
  await customizePresence.press("Enter");
  await expect(page.getByRole("button", { name: "Save Discord presence" })).toBeVisible();
  await customizePresence.press("Space");
  await page.getByLabel("Application ID", { exact: true }).fill("invalid");
  await page.getByLabel("Server ID").fill("127607669103001600");
  await page.getByLabel("Bot token").fill("e2e-disposable-token-never-used-for-login");
  await page.getByLabel("Discord application client secret", { exact: true }).fill("e2e-disposable-discord-secret");
  await page.getByRole("button", { name: "Save Discord credentials" }).click();
  await expect(page.locator("form").filter({ has: page.getByRole("button", { name: "Save Discord credentials" }) }).getByRole("alert")).toBeVisible();
  // Failed submissions must not leave credentials in the mounted setup form.
  await expect(page.getByLabel("Bot token")).toHaveValue("");
  await expect(page.getByLabel("Discord application client secret", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Application ID", { exact: true })).toHaveValue("invalid");
  await page.getByRole("button", { name: "Skip Discord" }).click();
  const secret = "e2e-disposable-twitch-client-secret";
  await page.getByLabel("Twitch client ID", { exact: true }).fill("e2etestclient1234567890");
  await page.getByLabel("Twitch client secret", { exact: true }).fill(secret);
  const saved = page.waitForResponse((response) => response.url().includes("settings.configureTwitch") && response.request().method() === "POST", { timeout: 30_000 });
  await page.getByRole("button", { name: "Save Twitch application" }).click();
  const savedResponse = await saved;
  expect(savedResponse.ok()).toBeTruthy();
  expect(await savedResponse.text()).not.toContain(secret);
  await expect(page.getByText("Twitch application saved.", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Twitch client secret", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Twitch client ID", { exact: true })).toHaveValue("e2etestclient1234567890");
  const settings = await context.request.get("/api/trpc/settings.get");
  const settingsBody = await settings.text();
  expect(settingsBody).not.toContain(secret);
  expect(settingsBody).not.toContain("twitchClientSecretEnc");
  const redirect = await context.request.get("/api/twitch/connect/broadcaster", { maxRedirects: 0 });
  expect(redirect.status()).toBe(307);
  expect(new URL(redirect.headers().location!).hostname).toBe("id.twitch.tv");
  await page.getByRole("button", { name: "Open my dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Continue setup/ })).toHaveCount(0);
  await expect(page.locator(".sidebar .shell-brand small")).toHaveText("WolfAide E2E");
  await snapshot(page, info, "creator-dashboard");
  let releaseFeatures!: () => void;
  const featuresGate = new Promise<void>((resolve) => { releaseFeatures = resolve; });
  const featuresRequest = /\/api\/trpc\/[^?]*features\.list/;
  const featuresHandlers: Promise<void>[] = [];
  await page.route(featuresRequest, (route) => {
    const handled = (async () => { await featuresGate; await route.continue(); })();
    featuresHandlers.push(handled);
    return handled;
  });
  try {
    await desktopNav.getByRole("link", { name: "Features", exact: true }).click();
    const loading = page.getByRole("status").filter({ hasText: "Loading features…" });
    await expect(loading).toBeVisible();
    await expect(loading).toHaveAttribute("aria-live", "polite");
    await expect(loading.locator(".loading-preview")).toHaveAttribute("aria-hidden", "true");
    await expect(loading.locator(".loading-preview")).toHaveAttribute("aria-busy", "true");
    await snapshot(page, info, "features-loading-skeleton");
  } finally {
    releaseFeatures();
    // Finish actual continuations before changing interception; keep errors visible.
    await Promise.all(featuresHandlers);
    await page.unrouteAll({ behavior: "wait" });
  }
  const presence = page.getByRole("region", { name: "Discord", exact: true });
  const presenceSwitch = presence.getByRole("switch", { name: "Discord presence" });
  await expect(presenceSwitch).toBeChecked();
  await expect(page.getByRole("switch", { name: "Twitch · Uptime commands" })).toBeChecked();
  await expect(presence.getByRole("link", { name: "Edit Discord presence" })).toHaveAttribute("href", "/dashboard/settings#discord-presence");
  await presenceSwitch.click();
  await expect(presenceSwitch).not.toBeChecked();
  await expect(presenceSwitch).toBeEnabled();
  await presenceSwitch.press("Space");
  await expect(presenceSwitch).toBeChecked();
  await expect(presenceSwitch).toBeEnabled();
  await expect(page.getByRole("switch", { name: "Twitch · Channel Point redeems" })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Set up channel points" })).toHaveAttribute("href", "/dashboard/rewards");
  await snapshot(page, info, "desktop-features");
  let mutationAttempts = 0;
  page.on("request", (request) => { if (request.url().includes("features.update") && request.method() === "POST") mutationAttempts++; });
  await context.setOffline(true);
  await presenceSwitch.click();
  await expect(page.getByRole("alert").filter({ hasText: /fetch|network/i })).toBeVisible();
  const offlineBanner = page.getByRole("status").filter({ hasText: "You’re offline." });
  await expect(offlineBanner).toBeVisible();
  const bannerBox = await offlineBanner.boundingBox();
  const brandBox = await page.locator(".sidebar .brand").boundingBox();
  expect(bannerBox && brandBox && bannerBox.y + bannerBox.height <= brandBox.y).toBeTruthy();
  await snapshot(page, info, "offline-feature-control");
  const desktopViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 844 });
  await expect.poll(async () => {
    const wrapped = await offlineBanner.boundingBox(), header = await page.locator(".mobile-topbar").boundingBox();
    return Boolean(wrapped && header && wrapped.height > bannerBox!.height && header.y >= wrapped.y + wrapped.height - 1);
  }, { message: "Wrapped offline notice must reserve space above mobile navigation" }).toBeTruthy();
  await snapshot(page, info, "offline-wrapped-mobile", false);
  await page.setViewportSize(desktopViewport);
  const reconnectReadback = page.waitForResponse((response) => response.url().includes("features.list") && response.request().method() === "GET", { timeout: 30_000 });
  await context.setOffline(false);
  await reconnectReadback;
  await expect(offlineBanner).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue("--offline-banner-height"))).toBe("");
  await expect.poll(async () => (await page.locator(".sidebar").boundingBox())?.y).toBe(0);
  await expect(presenceSwitch).toBeChecked();
  expect(mutationAttempts).toBe(1);
  await desktopNav.getByRole("link", { name: "Staff access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Staff access", exact: true })).toBeVisible();
  const leadRoles = page.getByText(/^Twitch lead moderators \(/);
  const leadIds = page.getByLabel("Twitch user IDs");
  await expect(leadIds).toBeHidden();
  await leadRoles.press("Enter");
  await expect(leadIds).toBeVisible();
  await leadRoles.press("Space");
  await expect(leadIds).toBeHidden();
  await page.getByLabel("Where the role comes from").selectOption("twitch");
  await page.getByRole("combobox", { name: /^Existing role/ }).selectOption("vip");
  await expect(page.getByLabel("Dashboard role")).toHaveValue("vip");
  await page.getByRole("combobox", { name: /^Existing role/ }).selectOption("subscriber");
  await expect(page.getByLabel("Dashboard role")).toHaveValue("subscriber");
  await page.getByRole("button", { name: "Add Twitch starter mappings" }).click();
  await expect(page.getByText("Twitch starter mappings saved.", { exact: false })).toBeVisible();
  expect(await page.getByRole("button", { name: "Remove mapping" }).count()).toBe(3);
  await desktopNav.getByRole("link", { name: "Channel points", exact: true }).click();
  await expect(page.getByRole("button", { name: "Create reward", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Enable reward connection" })).toBeEnabled();
  await snapshot(page, info, "channel-points-needs-authorization");
  await expect(page.getByText("Connection disabled", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh from Twitch" })).toHaveCount(0);
  await page.getByRole("button", { name: "Enable reward connection" }).click();
  await expect(page.getByText("Creator setup needed", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Authorize rewards on Twitch" })).toBeVisible();
  const authorize = await context.request.get("/api/twitch/connect/broadcaster", { maxRedirects: 0 });
  expect(new URL(authorize.headers().location!).searchParams.get("scope")).toContain("channel:manage:redemptions");
  await expect(page.getByRole("button", { name: "Create reward", exact: true })).toHaveCount(0);
  await expect(page.getByText("Authorized & eligible", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Disable reward connection" }).click();
  await desktopNav.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.locator("#profile-picture")).toBeVisible();
  await selectSettings(page, "twitch-connection", "Twitch connection");
  await expect(page.getByLabel("Twitch client secret", { exact: true })).toHaveValue("");
  await selectSettings(page, "profile-picture", "Profile picture");
  await snapshot(page, info, "desktop-settings");
  const picture = page.locator("#profile-picture");
  await expect(picture.getByRole("heading", { name: "Your profile picture", exact: true })).toBeVisible();
  const upload = picture.getByLabel(/^Upload a picture/);
  await upload.setInputFiles({ name: "unsafe.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  await expect(picture.getByRole("alert")).toContainText("Choose a PNG, JPEG, or WebP");
  await upload.setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not an image") });
  const crop = page.getByRole("dialog", { name: "Crop profile picture", exact: true });
  await expect(crop.getByRole("alert")).toContainText("could not be opened");
  await expect(crop.getByRole("button", { name: "Save picture", exact: true })).toBeDisabled();
  await crop.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(crop).toHaveCount(0);
  await upload.setInputFiles({ name: "community.png", mimeType: "image/png", buffer: await pictureFixture(page) });
  await expect(crop.getByRole("button", { name: "Save picture", exact: true })).toBeEnabled();
  const preview = crop.getByRole("img", { name: "Profile crop preview", exact: true });
  const initialCrop = await preview.evaluate((node) => (node as HTMLCanvasElement).toDataURL());
  await preview.focus();
  await preview.press("ArrowRight");
  await expect.poll(() => preview.evaluate((node) => (node as HTMLCanvasElement).toDataURL())).not.toBe(initialCrop);
  await crop.getByLabel("Zoom", { exact: true }).focus();
  await crop.getByLabel("Zoom", { exact: true }).press("ArrowRight");
  await snapshot(page, info, "profile-picture-crop", false);
  await crop.getByRole("button", { name: "Save picture", exact: true }).click();
  await expect(crop).toHaveCount(0);
  await expect(picture.getByRole("status")).toHaveText("Profile picture saved.");
  await expect(picture.getByRole("button", { name: "Use saved upload", exact: true })).toHaveAttribute("aria-pressed", "true");
  const imageUrl = await picture.getByAltText("Your profile picture", { exact: true }).getAttribute("src");
  expect(imageUrl).toContain("/api/profile-picture");
  const privateImage = await context.request.get(imageUrl!);
  expect(privateImage.status()).toBe(200);
  expect(privateImage.headers()["content-type"]).toBe("image/webp");
  expect(privateImage.headers()["cache-control"]).toContain("no-store");
  expect((await request.get(imageUrl!)).status()).toBe(404);
  await picture.getByRole("button", { name: "Use initials", exact: true }).click();
  await expect(picture.getByRole("button", { name: "Use initials", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(picture.getByAltText("Your profile picture", { exact: true })).toHaveCount(0);
  await picture.getByRole("button", { name: "Use saved upload", exact: true }).click();
  await expect(picture.getByRole("button", { name: "Use saved upload", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(picture.getByAltText("Your profile picture", { exact: true })).toHaveAttribute("src", imageUrl!);
  await selectSettings(page, "preferences", "Preferences");
  await page.getByLabel("Enable my public channel page").check();
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(page.locator("#preferences").getByRole("status")).toContainText("preferences are up to date");
  await expect(desktopNav.getByRole("link", { name: "Public channel", exact: true })).toBeVisible();
  const publicPage = await context.request.get("/channel");
  expect(publicPage.status()).toBe(200);
  const publicHTML = await publicPage.text();
  expect(publicHTML).toContain("WolfAide E2E");
  expect(publicHTML).not.toContain(secret);
  expect(publicHTML).not.toContain("/api/profile-picture");
  expect((await request.get(imageUrl!)).status()).toBe(404);
  await page.getByLabel("Enable my public channel page").uncheck();
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(page.locator("#preferences").getByRole("status")).toContainText("preferences are up to date");
  await expect(desktopNav.getByRole("link", { name: "Public channel", exact: true })).toHaveCount(0);
  expect((await context.request.get("/channel")).status()).toBe(404);
  expect((await request.get(imageUrl!)).status()).toBe(404);
  for (const width of [1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, title] of [["/dashboard", "Overview"], ["/dashboard/features", "Features"], ["/dashboard/settings", "Settings"]]) {
      await test.step(`${title} desktop layout at ${width}px`, async () => {
        await page.goto(path!);
        const heading = page.getByRole("heading", { name: title!, exact: true });
        await expect(heading).toBeVisible();
        await expect(page.locator(".loading-state")).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${title} overflows at ${width}px`).toBeTruthy();
        await expect.poll(async () => {
          const headingBox = await heading.boundingBox();
          const footerEdge = await page.locator(".site-footer .footer-content").evaluate((element) => element.getBoundingClientRect().left + parseFloat(getComputedStyle(element).paddingLeft));
          return headingBox ? Math.abs(headingBox.x - footerEdge) : 1000;
        }, { message: "Workspace and footer content must share their left edge" }).toBeLessThanOrEqual(2);
        if (width === 1920) {
          const workspace = (await page.locator("main.workspace").boundingBox())!, frame = (await page.locator(".workspace-frame").boundingBox())!;
          expect(workspace.width, "Wide workspace stays bounded").toBeLessThan(frame.width);
          expect(Math.abs(workspace.x + workspace.width / 2 - (frame.x + frame.width / 2)), "Wide workspace is centered beside the sidebar").toBeLessThanOrEqual(2);
        }
        if (path === "/dashboard/features") {
          const cards = page.locator(".feature-grid > section");
          await expect(cards.nth(1)).toBeVisible();
          const first = (await cards.nth(0).boundingBox())!, second = (await cards.nth(1).boundingBox())!;
          if (width >= 1200) expect(Math.abs(first.y - second.y)).toBeLessThanOrEqual(2);
          else expect(Math.abs(first.x - second.x)).toBeLessThanOrEqual(2);
        }
        if (path === "/dashboard/settings") {
          await expect(page.locator(".sidebar").getByRole("navigation", { name: "Settings sections", exact: true })).toBeVisible();
          await expect(page.locator("main.workspace").getByRole("navigation", { name: "Settings sections", exact: true })).toHaveCount(0);
          await selectSettings(page, "preferences", "Preferences");
          if (width === 1440) {
            await context.setOffline(true);
            await expect(offlineBanner).toBeVisible();
            await expect.poll(async () => {
              const notice = await offlineBanner.boundingBox(), sidebar = await page.locator(".sidebar").boundingBox();
              return Boolean(notice && sidebar && sidebar.y >= notice.y + notice.height - 1);
            }, { message: "The main Settings sidebar must clear the offline notice" }).toBeTruthy();
            await context.setOffline(false);
            await expect(offlineBanner).toHaveCount(0);
            await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue("--offline-banner-height"))).toBe("");
          }
          await selectSettings(page, "profile-picture", "Profile picture");
        }
        if (width === 1440 || path === "/dashboard") await snapshot(page, info, `desktop-${width}-${title!.toLowerCase()}-viewport`, false);
        await page.getByRole("contentinfo").getByRole("button", { name: "Cookie information", exact: true }).evaluate((element) => element.scrollIntoView({ block: "center" }));
        const sidebar = (await page.locator(".sidebar").boundingBox())!;
        expect(Math.abs(sidebar.y), "Sidebar stays at the viewport top while footer is visible").toBeLessThanOrEqual(1);
        expect(sidebar.x).toBeGreaterThanOrEqual(0);
        expect(sidebar.y + sidebar.height).toBeLessThanOrEqual(901);
        await expect(desktopNav.getByRole("link", { name: "Overview", exact: true })).toBeInViewport();
        await expect(page.locator(".sidebar-bottom").getByRole("button", { name: "Sign out", exact: true })).toBeInViewport();
      });
    }
  }
  expect(runtimeErrors).toEqual([]);
});

async function channelVisibility(context: BrowserContext) {
  const settingsResponse = await context.request.get("/api/trpc/settings.get");
  expect(settingsResponse.ok()).toBeTruthy();
  const original = (await settingsResponse.json()).result.data as { botNameSource: string; botName: string; commandPrefix: string; publicDescription: string; publicPageEnabled: boolean };
  expect(typeof original.botName).toBe("string");
  const updateVisibility = async (enabled: boolean) => {
    const response = await context.request.post("/api/trpc/settings.updateCore", {
      headers: { Origin: process.env.E2E_BASE_URL ?? "http://localhost:3001" },
      data: { botNameSource: original.botNameSource, ...(original.botNameSource === "custom" ? { botName: original.botName } : {}), commandPrefix: original.commandPrefix, publicDescription: original.publicDescription, publicPageEnabled: enabled },
    });
    expect(response.ok()).toBeTruthy();
  };
  return { prefix: original.commandPrefix, original: original.publicPageEnabled, update: updateVisibility };
}

test("mobile setup and desktop manage Twitch commands and timers without exposing private text", async ({ page, context, request }, info) => {
  await login(page);
  const visibility = await channelVisibility(context);
  const command = "schedule" + crypto.randomUUID().replaceAll("-", "").slice(0, 24);
  const trigger = visibility.prefix + command;
  const timer = "Stretch break " + command;
  const message = "Testing a private draft on the local workspace.";
  const dialog = page.getByRole("dialog");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const section = (name: string) => page.getByRole("navigation", { name: "Feature sections" }).getByRole("link", { name });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const remove = async (name: string, kind: string) => {
    await button("Delete " + name).click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("article", { name })).toBeVisible();
    await button("Delete " + name).click();
    await dialog.getByRole("button", { name: "Delete " + kind }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("article", { name })).toHaveCount(0);
  };
  const quickLinks = page.getByRole("navigation", { name: "Workspace tools" });
  await expect(quickLinks.getByRole("link", { name: "Twitch timers" })).toHaveAttribute("href", "/dashboard/features?tab=timers");
  await quickLinks.getByRole("link", { name: "Twitch commands" }).click();
  await expect(section("Commands")).toHaveAttribute("aria-current", "page");
  await button("Add command").press("Enter");
  const name = dialog.getByLabel("Command name", { exact: true });
  await expect(name).toBeFocused();
  await name.press("Shift+Tab");
  await expect(button("Save command")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button("Add command")).toBeFocused();
  await button("Add command").click();
  await name.fill("uptime");
  await dialog.getByLabel("Reply", { exact: true }).fill(message);
  await button("Save command").click();
  await expect(dialog.getByRole("alert")).toContainText("built-in");
  await expect(name).toBeFocused();
  await name.fill(trigger.toUpperCase());
  await expect(dialog.getByLabel("Enabled")).not.toBeChecked();
  await button("Save command").click();
  await expect(page.getByRole("status").filter({ hasText: "saved and paused" })).toBeVisible();
  const on = page.getByRole("switch", { name: trigger, exact: true });
  await expect(on).not.toBeChecked();
  await button("Add command").click();
  await name.fill(command);
  await dialog.getByLabel("Reply", { exact: true }).fill(message);
  await button("Save command").click();
  await expect(dialog.getByRole("alert")).toContainText("already uses");
  await expect(dialog.getByLabel("Reply", { exact: true })).toHaveValue(message);
  await button("Cancel").click();
  await on.click();
  await expect(on).toBeChecked();
  await page.reload();
  await expect(on).toBeChecked();
  await button("Edit " + trigger).click();
  await dialog.getByLabel("Reply", { exact: true }).fill(message + " Edited.");
  await button("Save command").click();
  await expect(page.getByRole("article", { name: trigger })).toContainText("Edited.");
  await fits();
  await snapshot(page, info, "custom-command", false);
  await section("Timers").click();
  await button("Add timer").click();
  await dialog.getByLabel("Timer name", { exact: true }).fill(timer);
  const minutes = dialog.getByLabel("Interval in minutes", { exact: true });
  await minutes.fill("0");
  await dialog.getByLabel("Chat message", { exact: true }).fill("Time for a quick stretch.");
  await dialog.getByLabel("Enabled").check();
  await button("Save timer").click();
  await expect(minutes).toBeFocused();
  await minutes.fill("15");
  await snapshot(page, info, "add-timer", false);
  await button("Save timer").click();
  await expect(page.getByRole("article", { name: timer })).toContainText("Every 15 minutes");
  await page.reload();
  await expect(page.getByRole("switch", { name: timer })).toBeChecked();
  await fits();
  await page.goto("/dashboard");
  await page.locator(".command-reference summary").click();
  await expect(page.getByText(trigger, { exact: true })).toBeVisible();
  await expect(page.getByText("/" + command, { exact: true })).toHaveCount(0);
  try {
    await visibility.update(true);
    const publicResponse = await request.get("/channel");
    expect(publicResponse.status()).toBe(200);
    const html = await publicResponse.text();
    expect(html).toContain(trigger);
    expect(html).not.toContain(message);
    expect(html).not.toContain(timer);
    await page.goto("/channel");
    await page.setViewportSize({ width: 320, height: 720 });
    await page.getByRole("searchbox").fill(command);
    await expect(button("Copy " + trigger)).toBeVisible();
    await fits();
    await page.goto("/dashboard/features?tab=timers");
    await remove(timer, "timer");
    await section("Commands").click();
    await on.click();
    await expect(on).not.toBeChecked();
    expect(await (await request.get("/channel")).text()).not.toContain(trigger);
    await remove(trigger, "command");
  } finally {
    await visibility.update(visibility.original);
  }
});

test("reward queue shows requests first and explains unavailable actions", async ({ page }, info) => {
  await login(page);
  await page.route(/\/api\/trpc\/.*rewards\.get/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const procedures = new URL(route.request().url()).pathname.split("/").pop()!.split(",");
    const row = Array.isArray(json) ? json[procedures.indexOf("rewards.get")] : json;
    Object.assign(row.result.data, {
      enabled: true, authorized: true, eligible: true, configured: true, twitchAppConfigured: true, reason: "",
      rewards: ["Hydrate", "Song request"].map((title, i) => ({
        rewardId: String(i), title, prompt: "", cost: 100, isEnabled: true, isManaged: i === 0,
        autoFulfill: false, userInputRequired: false, chatResponse: null,
      })),
      redemptions: ["0", "1", "0", "2"].map((rewardId, i) => ({
        rewardId, redemptionId: String(i), userLogin: `viewer${i}`, input: "", status: "pending",
        actionState: i === 2 ? "processing" : "pending", receivedAt: "2026-12-11T17:00:00Z",
      })),
    });
    await route.fulfill({ response, json });
  });
  await page.goto("/dashboard/rewards");
  const queue = page.getByRole("region", { name: "Redemption queue" });
  await expect(queue.getByText("4 pending")).toBeVisible();
  const requests = queue.getByRole("article");
  await expect(requests.nth(0).getByRole("button", { name: "Mark fulfilled" })).toBeEnabled();
  await expect(requests.nth(1)).toContainText("app that created");
  await expect(requests.nth(2)).toContainText("already being processed");
  await expect(requests.nth(3)).toContainText("Refresh from Twitch");
  await expect(queue.locator("button:disabled")).toHaveCount(6);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const form = page.getByRole("heading", { name: "Create a reward" });
    expect((await queue.boundingBox())!.y).toBeLessThan((await form.boundingBox())!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await snapshot(page, info, `simulated-queue-${width}`, false);
  }
});

test("mobile setup keeps Twitch tools scoped to the selected channel", async ({ page }) => {
  await login(page);
  const channel = { id: "294815", login: "secondary_fixture", enabled: false, muted: false, authorized: false };
  await page.route(/\/api\/trpc\/.*(?:targets\.list|twitchChat\.list)/, async (route) => {
    const url = new URL(route.request().url());
    const procedures = url.pathname.split("/").pop()!.split(",");
    const inputs = JSON.parse(url.searchParams.get("input") || "{}");
    const response = await route.fetch();
    const json = await response.json();
    const rows = Array.isArray(json) ? json : [json];
    const targetsIndex = procedures.indexOf("targets.list");
    const chatIndex = procedures.indexOf("twitchChat.list");
    if (targetsIndex !== -1) rows[targetsIndex] = { result: { data: {
      twitch: { primary: { id: "265778", login: "primary_fixture" }, channels: [channel] },
      discord: { primaryId: null, guilds: [] },
    } } };
    if (chatIndex !== -1 && inputs[chatIndex]?.channelId === channel.id) rows[chatIndex] = { result: { data: { items: [], prefix: "!" } } };
    await route.fulfill({ response, status: 200, json: Array.isArray(json) ? rows : rows[0] });
  });
  await page.goto("/dashboard/settings#twitch-channels");
  const settings = page.getByRole("region", { name: "Twitch channels" });
  await expect(settings.getByText("Waiting for broadcaster authorization")).toBeVisible();
  await expect(settings.getByRole("button", { name: "Enable channel" })).toBeDisabled();
  await expect(settings.getByLabel("Broadcaster authorization link")).toHaveValue(new RegExp(`/api/twitch/channel/${channel.id}$`));
  await settings.getByRole("button", { name: "Remove channel" }).click();
  const dialog = page.getByRole("dialog", { name: `Remove #${channel.login}?` });
  await expect(dialog).toContainText("permanently deletes the channel’s commands and timers");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await settings.getByRole("link", { name: "Commands" }).click();
  const selector = page.getByRole("combobox", { name: "Twitch channel", exact: true });
  await expect(selector).toHaveValue(channel.id);
  await expect(page.getByRole("button", { name: "Add command" })).toBeEnabled();
  await page.getByRole("link", { name: "Timers", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`tab=timers&channel=${channel.id}$`));
  await expect(page.getByRole("button", { name: "Add timer" })).toBeEnabled();
  await selector.selectOption("");
  await expect(page).toHaveURL(/tab=timers$/);
  await page.goto("/dashboard/features?tab=commands&channel=294816");
  await expect(page.getByRole("link", { name: "Open the primary channel" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add command" })).toHaveCount(0);
});

test("appearance follows the system and remembers explicit themes without runtime errors", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await login(page);
  const html = page.locator("html"), quickTheme = page.getByRole("combobox", { name: /^Color theme/ });
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(quickTheme).toHaveValue("system");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.goto("/dashboard/settings#appearance");
  const appearance = page.locator("#appearance");
  await expect(appearance.getByRole("heading", { name: "Appearance", exact: true })).toBeVisible();
  const sectionNav = page.locator(".sidebar").getByRole("navigation", { name: "Settings sections", exact: true });
  await selectSettings(page, "preferences", "Preferences");
  await page.getByLabel("Bot name source").selectOption("custom");
  const nameInput = page.getByLabel("Bot display name"), originalName = await nameInput.inputValue();
  await nameInput.fill("Unsaved theme navigation check");
  await selectSettings(page, "appearance", "Appearance");
  await expect(sectionNav.getByRole("link", { name: "Appearance", exact: true })).toHaveAttribute("aria-current", "location");
  await expect(nameInput).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/#preferences$/);
  await expect(nameInput).toBeVisible();
  await expect(nameInput).toHaveValue("Unsaved theme navigation check");
  await page.goForward();
  await expect(page).toHaveURL(/#appearance$/);
  await expect(appearance).toBeVisible();
  await selectSettings(page, "preferences", "Preferences");
  await nameInput.fill(originalName);
  await page.evaluate(() => { window.location.hash = "not-a-settings-section"; });
  await expect(page.locator("#profile-picture")).toBeVisible();
  await expect(page.locator("#preferences")).toBeHidden();
  await selectSettings(page, "appearance", "Appearance");
  await appearance.getByRole("radio", { name: "Dark", exact: true }).check();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(appearance.getByRole("radio", { name: "Dark", exact: true })).toBeChecked();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).toHaveAttribute("data-theme", "dark");
  await appearance.getByRole("radio", { name: "System", exact: true }).check();
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveAttribute("data-theme", "dark");
  for (const theme of ["dark", "light"]) {
    await quickTheme.selectOption(theme);
    await expect(html).toHaveAttribute("data-theme", theme);
    for (const [path, title] of [["/dashboard", "Overview"], ["/dashboard/features", "Features"], ["/dashboard/settings", "Settings"]]) {
      await page.goto(path!);
      await expect(page.getByRole("heading", { name: title!, exact: true })).toBeVisible();
      await expect(page.locator(".loading-state")).toHaveCount(0);
      await expect(html).toHaveAttribute("data-theme", theme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
      await readableText(page.getByRole("heading", { name: title!, exact: true }));
      await readableText(page.locator(path === "/dashboard" ? ".connection-body .service-detail" : ".panel p").first());
      await readableText(page.locator(".sidebar a[aria-current='page']"));
      const background = await page.locator("body").evaluate((element) => getComputedStyle(element).backgroundColor);
      await expect(page.locator(".sidebar")).toHaveCSS("background-color", background);
      await expect(page.locator(".sidebar")).toHaveCSS("border-right-width", "0px");
      if (path === "/dashboard") {
        await readableText(page.locator(".connection-card .status").first());
        const action = page.locator(".connection-actions .button").first();
        await expect(action).toBeEnabled();
        await readableText(action);
        const reference = page.locator(".command-reference");
        await expect(reference).not.toHaveAttribute("open", "");
        await reference.locator("summary").focus();
        await reference.locator("summary").press("Enter");
        await expect(reference.locator("tbody tr")).toHaveCount(5);
        await brandFonts(page);
        await expect(reference.locator("code").first()).toHaveCSS("font-family", /MDW JetBrains Mono/);
        await reference.locator("summary").click();
      }
      if (path === "/dashboard/settings") {
        await selectSettings(page, "preferences", "Preferences");
        await readableText(page.getByLabel("Command prefix"));
        await selectSettings(page, "profile-picture", "Profile picture");
      }
      await snapshot(page, info, `theme-${theme}-1440-${title!.toLowerCase()}`, false);
    }
    if (theme === "dark") {
      await page.getByLabel(/^Upload a picture/).setInputFiles({ name: "theme-profile.png", mimeType: "image/png", buffer: await pictureFixture(page) });
      const crop = page.getByRole("dialog", { name: "Crop profile picture", exact: true });
      await expect(crop.getByRole("button", { name: "Save picture", exact: true })).toBeEnabled();
      await readableText(crop.getByRole("button", { name: "Save picture", exact: true }));
      await snapshot(page, info, "gallery-dark-desktop-crop", false);
      await page.goBack();
      await expect(page).toHaveURL(/#preferences$/);
      await expect(page.locator("#preferences")).toBeVisible();
      await expect(crop).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
      await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).not.toBe("hidden");
      await selectSettings(page, "profile-picture", "Profile picture");
      await expect(crop).toHaveCount(0);
    }
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "light");
  expect(errors).toEqual([]);
});

test("mobile setup, feature, access and reward pages remain usable", async ({ page, context }, info) => {
  // The two-width screenshot matrix needs extra time on two-core runners.
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const paths = ["/dashboard", "/setup", "/dashboard/features", "/access", "/dashboard/access", "/dashboard/rewards", "/dashboard/settings", "/privacy", "/terms"];
  // Compile the fixed routes before opening their browser pages. Otherwise a
  // newly compiled dev route can HMR-reload the page we are navigating away from.
  for (const path of paths) expect((await context.request.get(path)).ok()).toBeTruthy();
  await page.close();
  const navigation = await context.newPage();
  const themeErrors: string[] = [];
  navigation.on("pageerror", (error) => themeErrors.push(error.message));
  navigation.on("console", (message) => { if (message.type() === "error") themeErrors.push(message.text()); });
  const activate = (locator: Locator) => info.project.name === "mobile-webkit" ? locator.tap() : locator.click();
  try {
    await navigation.setViewportSize({ width: 390, height: 844 });
    await navigation.goto("/dashboard");
    const primary = navigation.getByRole("navigation", { name: "Primary navigation", exact: true });
    const more = primary.getByRole("button", { name: "More", exact: true });
    const dialog = navigation.getByRole("dialog", { name: "More", exact: true });
    await expect(navigation.locator(".connection-card")).toHaveCount(2);
    for (const service of ["Discord", "Twitch"]) {
      await expect(navigation.getByRole("region", { name: `${service} connection`, exact: true }).locator(".connection-summary")).toBeInViewport();
    }
    await brandFonts(navigation);
    await expect(primary).toBeVisible();
    await expect(navigation.getByRole("navigation", { name: "Main navigation", exact: true })).toBeHidden();
    await expect(primary.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(more).toBeEnabled();
    await more.focus();
    await more.press("Enter");
    await expect(dialog).toBeVisible();
    await expect(navigation.getByRole("navigation", { name: "Primary navigation", exact: true, includeHidden: true }).getByRole("button", { name: "More", exact: true, includeHidden: true })).toHaveAttribute("aria-expanded", "true");
    await expect(dialog.getByRole("button", { name: "Close menu" })).toBeFocused();
    expect(await navigation.evaluate(() => [document.body.style.overflow, document.documentElement.style.overflow])).toEqual(["hidden", "hidden"]);
    await navigation.keyboard.press("Shift+Tab");
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBeTruthy();
    await expect(dialog.getByRole("button", { name: "Sign out", exact: true })).toBeFocused();
    await navigation.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Close menu" })).toBeFocused();
    await navigation.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(more).toBeFocused();
    await expect.poll(() => navigation.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
    await activate(navigation.getByRole("button", { name: "Open menu", exact: true }));
    await expect(dialog).toBeVisible();
    await activate(dialog.getByRole("button", { name: "Close menu" }));
    await expect(dialog).toBeHidden();
    await activate(more);
    await expect(dialog).toBeVisible();
    await snapshot(navigation, info, "mobile-more-menu", false);
    if (info.project.name === "mobile-webkit") await navigation.touchscreen.tap(8, 8);
    else await navigation.mouse.click(8, 8);
    await expect(dialog).toBeHidden();
    for (const [name, path] of [["Features", "/dashboard/features"], ["Rewards", "/dashboard/rewards"], ["Home", "/dashboard"]]) {
      await activate(primary.getByRole("link", { name, exact: true }));
      await expect(navigation).toHaveURL(new RegExp(`${path}$`));
      await expect(primary.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page");
    }
    await activate(more);
    await activate(dialog.getByRole("link", { name: "Settings", exact: true }));
    await expect(navigation).toHaveURL(/\/dashboard\/settings$/);
    await expect(dialog).toBeHidden();
    await expect(more).toHaveAttribute("data-active", "true");
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await activate(more);
    await activate(dialog.getByRole("link", { name: "My accounts", exact: true }));
    await expect(navigation.getByRole("heading", { name: "Your community roles" })).toBeVisible();
    await expect(navigation.getByText("Creator · Full access to this workspace.", { exact: true })).toBeVisible();
    await expect(navigation.getByRole("link", { name: "Link Twitch", exact: true })).toBeVisible();
    await expect(navigation.getByRole("link", { name: "Set up Discord", exact: true })).toHaveAttribute("href", "/dashboard/settings#discord-connection");
    await expect(navigation.getByRole("link", { name: "Link Discord", exact: true })).toHaveCount(0);
    const mobileTheme = navigation.getByRole("combobox", { name: /^Color theme/ });
    await navigation.emulateMedia({ colorScheme: "dark" });
    await expect(navigation.locator("html")).toHaveAttribute("data-theme", "dark");
    await navigation.emulateMedia({ colorScheme: "light" });
    await expect(navigation.locator("html")).toHaveAttribute("data-theme", "light");
    await mobileTheme.selectOption("dark");
    for (const [path, title] of [["/dashboard", "Overview"], ["/dashboard/features", "Features"], ["/dashboard/rewards", "Rewards"], ["/dashboard/access", "Staff-access"], ["/access", "My-accounts"], ["/dashboard/settings", "Settings"]]) {
      await navigation.goto(path!);
      await expect(navigation.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(navigation.locator(".loading-state")).toHaveCount(0);
      await expect(navigation.locator("html")).toHaveAttribute("data-theme", "dark");
      expect(await navigation.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
      await readableText(navigation.getByRole("heading", { level: 1 }));
      if (path!.startsWith("/dashboard")) await readableText(navigation.locator(".mobile-tabs [aria-current='page'], .mobile-tabs [data-active]").first());
      await snapshot(navigation, info, `theme-dark-390-${title!.toLowerCase()}`, false);
      await snapshot(navigation, info, `gallery-dark-mobile-${title!.toLowerCase()}`, true);
    }
    await expect(navigation.getByRole("combobox", { name: "Settings section", exact: true })).toBeVisible();
    for (const [label, slug] of [["Appearance", "appearance"], ["Preferences", "preferences"], ["Discord presence", "discord-presence"], ["Discord connection", "discord-connection"], ["Twitch connection", "twitch-connection"]]) {
      await selectSettings(navigation, slug!, label!);
      await snapshot(navigation, info, `gallery-dark-mobile-settings-${slug}`, false);
    }
    await selectSettings(navigation, "profile-picture", "Profile picture");
    await navigation.getByLabel(/^Upload a picture/).setInputFiles({ name: "dark-mobile-profile.png", mimeType: "image/png", buffer: await pictureFixture(navigation) });
    const darkCrop = navigation.getByRole("dialog", { name: "Crop profile picture", exact: true });
    await expect(darkCrop.getByRole("button", { name: "Save picture", exact: true })).toBeEnabled();
    await readableText(darkCrop.getByRole("button", { name: "Save picture", exact: true }));
    await snapshot(navigation, info, "gallery-dark-mobile-crop", false);
    await activate(darkCrop.getByRole("button", { name: "Cancel", exact: true }));
    await activate(more);
    await expect(dialog).toBeVisible();
    await readableText(dialog.getByRole("link", { name: "Settings", exact: true }));
    await snapshot(navigation, info, "gallery-dark-mobile-more", false);
    await activate(dialog.getByRole("button", { name: "Close menu", exact: true }));
    await mobileTheme.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await snapshot(navigation, info, "gallery-dark-mobile-footer", false);
    await navigation.goto("/setup");
    for (const [step, heading] of [["workspace", "A home for your community"], ["discord", "Bring your Discord bot"], ["twitch", "Meet your Twitch accounts"]]) {
      await expect(navigation.getByRole("heading", { name: heading!, exact: true })).toBeVisible();
      await snapshot(navigation, info, `gallery-dark-mobile-setup-${step}`);
      if (step !== "twitch") await navigation.getByRole("button", { name: step === "workspace" ? "Save and continue to Discord →" : "Skip Discord →", exact: true }).click();
    }
    await mobileTheme.selectOption("light");
    await navigation.emulateMedia({ colorScheme: "dark" });
    await expect(navigation.locator("html")).toHaveAttribute("data-theme", "light");
    await navigation.reload();
    await expect(navigation.locator("html")).toHaveAttribute("data-theme", "light");
    expect(themeErrors).toEqual([]);
  } finally {
    await navigation.close();
  }
  for (const width of [390, 360]) {
    for (const path of paths) {
      const screen = await context.newPage();
      try {
      await screen.setViewportSize({ width, height: 844 });
      await screen.goto(path);
      await expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(screen.getByText(/Loading (features|staff access|channel points|your settings|settings|your workspace)|Checking your access/)).toHaveCount(0);
      expect(await screen.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${path} overflows at ${width}px`).toBeTruthy();
      const smallTargets = await screen.locator("button:visible, a.button:visible").evaluateAll((elements) => elements.filter((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.width < 24 || bounds.height < 24;
      }).map((element) => element.textContent?.trim()));
      expect(smallTargets, `${path} has touch targets below 24px`).toEqual([]);
      const smallPrimaryTargets = await screen.locator(".button.primary:visible, [role=tab]:visible").evaluateAll((elements) => elements.filter((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.width < 44 || bounds.height < 44;
      }).map((element) => element.textContent?.trim()));
      expect(smallPrimaryTargets, `${path} primary touch targets must reach 44px`).toEqual([]);
      if (path === "/dashboard/features") {
        const cards = screen.locator(".feature-grid > section");
        await expect(cards.nth(1)).toBeVisible();
        const first = (await cards.nth(0).boundingBox())!, second = (await cards.nth(1).boundingBox())!;
        expect(Math.abs(first.x - second.x), "Mobile features use one column").toBeLessThanOrEqual(2);
        expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
      }
      if (path === "/dashboard/settings") {
        await expect(screen.getByRole("combobox", { name: "Settings section", exact: true })).toBeVisible();
        await expect(screen.locator("main.workspace").getByRole("navigation", { name: "Settings sections", exact: true })).toHaveCount(0);
        await selectSettings(screen, "appearance", "Appearance");
        await selectSettings(screen, "profile-picture", "Profile picture");
      }
      await snapshot(screen, info, `mobile-${width}-${path.replaceAll("/", "-")}`);
      if (path === "/dashboard/settings" && width === 390) {
        await screen.getByLabel(/^Upload a picture/).setInputFiles({ name: "mobile-community.png", mimeType: "image/png", buffer: await pictureFixture(screen) });
        const crop = screen.getByRole("dialog", { name: "Crop profile picture", exact: true });
        await expect(crop.getByRole("button", { name: "Save picture", exact: true })).toBeEnabled();
        expect(await screen.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
        await expect.poll(async () => {
          const box = await crop.boundingBox(), viewport = screen.viewportSize();
          return Boolean(box && viewport && box.x >= 15 && box.y >= 15
            && box.x + box.width <= viewport.width - 15 && box.y + box.height <= viewport.height - 15);
        }, { message: "Crop dialog must retain a 16px viewport gutter on every side" }).toBeTruthy();
        await snapshot(screen, info, "mobile-profile-picture-crop", false);
        const reset = crop.getByRole("button", { name: "Reset crop", exact: true });
        if (info.project.name === "mobile-webkit") await reset.tap(); else await reset.click();
        const cancel = crop.getByRole("button", { name: "Cancel", exact: true });
        if (info.project.name === "mobile-webkit") await cancel.tap(); else await cancel.click();
        await expect(crop).toHaveCount(0);
        await expect.poll(() => screen.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
      }
      if (path === "/dashboard" || path === "/dashboard/features") {
        await snapshot(screen, info, `mobile-${width}-${path.replaceAll("/", "-")}-viewport`, false);
      }
      if (path.startsWith("/dashboard")) {
        const tabs = screen.getByRole("navigation", { name: "Primary navigation", exact: true });
        await expect(tabs).toBeVisible();
        const undersized = await tabs.locator("a, button").evaluateAll((elements) => elements.filter((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.width < 44 || bounds.height < 44;
        }).map((element) => element.textContent?.trim()));
        expect(undersized).toEqual([]);
        const last = screen.locator("main button:visible, main a.button:visible, main input:visible, main textarea:visible, main select:visible").last();
        if (await last.count()) {
          await last.evaluate((element) => element.scrollIntoView({ block: "center" }));
          await expect.poll(async () => {
            const control = await last.boundingBox();
            const bar = await tabs.boundingBox();
            return Boolean(control && bar && control.y >= 0 && control.y + control.height <= bar.y + 1);
          }, { message: `${path} last control must clear the bottom navigation` }).toBeTruthy();
        }
        if (path === "/dashboard/settings" && width === 390) {
          const footer = screen.getByRole("contentinfo");
          for (const control of [
            footer.getByRole("link", { name: "MrDemonWolf, Inc.", exact: true }),
            footer.getByRole("link", { name: "Terms of Service", exact: true }),
            footer.getByRole("button", { name: "Cookie information", exact: true }),
          ]) {
            await control.evaluate((element) => element.scrollIntoView({ block: "center" }));
            expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
            await expect.poll(async () => {
              const box = await control.boundingBox(), bar = await tabs.boundingBox();
              return Boolean(box && bar && box.y >= 0 && box.y + box.height <= bar.y + 1);
            }, { message: "Mobile footer controls must clear the fixed tabs" }).toBeTruthy();
          }
          await snapshot(screen, info, "mobile-footer", false);
        }
      }
      } finally {
        await screen.close();
      }
    }
  }
});

test("mobile setup navigation keeps settings drafts through rotation and desktop resizing", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await login(page);
  const tabs = page.getByRole("navigation", { name: "Primary navigation" });
  const more = tabs.getByRole("button", { name: "More" });
  const menu = page.getByRole("dialog", { name: "More" });
  const touch = info.project.name === "mobile-webkit";
  const openMenu = () => touch ? more.tap() : more.click();
  await openMenu();
  await expect(menu.getByRole("button", { name: "Sign out" })).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("button", { name: "Sign out" })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(page.locator(".sidebar")).toBeHidden();
  await expect(tabs).toBeVisible();
  const twitch = page.getByRole("region", { name: "Twitch connection" }).locator(".connection-summary");
  await expect(twitch).toBeVisible();
  const summary = (await twitch.boundingBox())!;
  expect(summary.y + summary.height).toBeLessThanOrEqual((await tabs.boundingBox())!.y);
  await snapshot(page, info, "landscape-overview", false);
  await openMenu();
  await menu.getByRole("link", { name: "Settings", exact: true }).click();
  const picker = page.getByRole("combobox", { name: "Settings section" });
  await picker.selectOption("preferences");
  const source = page.getByLabel("Bot name source");
  await source.selectOption("custom");
  for (const control of [picker, source]) {
    expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  const name = page.getByLabel("Bot display name");
  await name.fill("Unsaved rotation check");
  for (const width of [390, 768, 1023]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(picker).toHaveValue("preferences");
    await expect(more).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await openMenu();
  await expect(menu).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 720 });
  await expect(menu).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
  await expect(tabs).toBeHidden();
  await expect(picker).toBeHidden();
  const sidebar = page.getByRole("navigation", { name: "Main navigation" });
  await expect(sidebar.getByRole("link", { name: "Preferences" })).toHaveAttribute("aria-current", "location");
  const accounts = sidebar.getByRole("link", { name: "My accounts", exact: true });
  await expect(accounts).toBeInViewport({ ratio: 1 });
  const channels = sidebar.getByRole("link", { name: "Twitch channels", exact: true });
  // The touch project inherits platform keyboard preferences for tabbing to links.
  if (touch) await channels.focus();
  else {
    await sidebar.getByRole("link", { name: "Discord announcements", exact: true }).focus();
    await page.keyboard.press("Tab");
  }
  await expect(channels).toBeFocused();
  await expect(channels).toBeInViewport({ ratio: 1 });
  await expect(accounts).toBeInViewport({ ratio: 1 });
  await expect(name).toHaveValue("Unsaved rotation check");
});

test("production PWA installs offline shell while private API stays network-only", async ({ page, context, request }, info) => {
  const production = process.env.E2E_PRODUCTION_URL ?? "http://localhost:3006";
  const manifestResponse = await request.get(production + "/manifest.webmanifest");
  expect(manifestResponse.ok()).toBeTruthy();
  const manifest = await manifestResponse.json();
  expect(manifest).toMatchObject({ name: "Community Bot", display: "standalone", start_url: "/dashboard" });
  expect(manifest.icons).toHaveLength(2);
  for (const icon of manifest.icons) {
    const response = await request.get(production + icon.src);
    expect(response.ok()).toBeTruthy();
    expect(response.headers()["content-type"]).toContain("image/png");
  }
  expect((await request.get(production + "/sw.js")).ok()).toBeTruthy();
  expect((await request.get(production + "/offline.html")).ok()).toBeTruthy();
  await page.goto(production + "/login");
  try {
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 30_000 });
  } catch (cause) {
    const state = await page.evaluate(async () => ({
      secure: window.isSecureContext,
      registrations: (await navigator.serviceWorker.getRegistrations()).map((registration) => ({
        active: registration.active?.state,
        installing: registration.installing?.state,
        waiting: registration.waiting?.state,
      })),
    }));
    throw new Error(`Production service worker did not control the page: ${JSON.stringify(state)}`, { cause });
  }
  expect(await page.evaluate(async () => (await fetch("/api/trpc/settings.get")).status)).toBe(401);
  await context.setOffline(true);
  try {
    await page.goto(production + "/dashboard");
    await expect(page.getByRole("heading", { name: /offline/i })).toBeVisible();
    expect(await page.evaluate(async () => {
      try { await fetch("/api/trpc/settings.get"); return "served"; } catch { return "network-only"; }
    })).toBe("network-only");
    const cachedPaths = await page.evaluate(async () => {
      const paths: string[] = [];
      for (const name of await caches.keys()) for (const item of await (await caches.open(name)).keys()) paths.push(new URL(item.url).pathname);
      return paths;
    });
    expect(cachedPaths).toEqual(["/offline.html"]);
    await snapshot(page, info, "production-offline-shell");
  } finally {
    await context.setOffline(false);
  }
});

test("dark page gallery preserves public visibility and previews every dashboard destination", async ({ page, context, browser }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await page.getByRole("combobox", { name: /^Color theme/ }).selectOption("dark");
  const visibility = await channelVisibility(context);
  const publicContext = await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3001", colorScheme: "dark" });
  await blockExternalTraffic(publicContext);
  await publicContext.addInitScript(() => localStorage.setItem("community-bot:theme", "dark"));
  const publicPage = await publicContext.newPage();
  publicPage.on("pageerror", (error) => errors.push(error.message));
  publicPage.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  try {
    for (const [path, slug] of [["/dashboard", "overview"], ["/dashboard/features", "features"], ["/dashboard/rewards", "rewards"], ["/dashboard/access", "staff-access"], ["/access", "my-accounts"]]) {
      await page.goto(path!);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator(".loading-state")).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
      if (path === "/dashboard") {
        const tools = page.getByRole("navigation", { name: "Workspace tools", exact: true });
        for (const href of ["/dashboard/features", "/dashboard/rewards", "/dashboard/access"]) await expect(tools.locator(`a[href='${href}']`)).toHaveCount(1);
      }
      await snapshot(page, info, `gallery-dark-desktop-${slug}-viewport`, false);
      await snapshot(page, info, `gallery-dark-desktop-${slug}`);
    }
    await page.goto("/dashboard/settings");
    await expect(page.locator(".loading-state")).toHaveCount(0);
    for (const [label, slug] of [["Profile picture", "profile"], ["Appearance", "appearance"], ["Preferences", "preferences"], ["Discord presence", "discord-presence"], ["Discord connection", "discord-connection"], ["Twitch connection", "twitch-connection"]]) {
      await selectSettings(page, slug === "profile" ? "profile-picture" : slug!, label!);
      await snapshot(page, info, `gallery-dark-desktop-settings-${slug}`, false);
    }
    await snapshot(page, info, "gallery-dark-desktop-settings-all");
    await page.goto("/setup");
    for (const [step, heading] of [["workspace", "A home for your community"], ["discord", "Bring your Discord bot"], ["twitch", "Meet your Twitch accounts"]]) {
      await expect(page.getByRole("heading", { name: heading!, exact: true })).toBeVisible();
      await snapshot(page, info, `gallery-dark-desktop-setup-${step}`);
      if (step !== "twitch") await page.getByRole("button", { name: step === "workspace" ? "Save and continue to Discord →" : "Skip Discord →", exact: true }).click();
    }
    await visibility.update(true);
    for (const width of [1440, 390]) {
      await publicPage.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      const prefix = width === 390 ? "gallery-dark-mobile" : "gallery-dark-desktop";
      for (const [path, slug] of [["/login", "login"], ["/privacy", "privacy"], ["/terms", "terms"], ["/channel", "public-channel"], ["/offline.html", "offline"]]) {
        const response = await publicPage.goto(path!);
        expect(response?.status()).toBe(200);
        await expect(publicPage.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(publicPage.locator("html")).toHaveAttribute("data-theme", "dark");
        expect(await publicPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
        if (path === "/channel") {
          expect(await response!.text()).not.toContain("/api/profile-picture");
          const cover = (await publicPage.locator(".channel-cover").boundingBox())!;
          const icon = publicPage.locator(".channel-icon img");
          await expect(icon).toHaveAttribute("src", "/brand/logo.svg");
          await expect.poll(() => icon.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBeTruthy();
          const iconBox = (await publicPage.locator(".channel-icon").boundingBox())!;
          expect(iconBox.y).toBeLessThan(cover.y + cover.height);
          expect(iconBox.y + iconBox.height).toBeGreaterThan(cover.y + cover.height);
          await expect(publicPage.getByRole("heading", { name: "Bot status", exact: true })).toBeVisible();
          await expect(publicPage.getByRole("heading", { name: "Chat commands", exact: true })).toBeVisible();
          await readableText(publicPage.getByRole("heading", { level: 1 }));
          await readableText(publicPage.locator(".panel p").first());
          await readableText(publicPage.locator(".status").first());
          await brandFonts(publicPage);
          await expect(publicPage.locator(".command-directory code").first()).toHaveCSS("font-family", /MDW JetBrains Mono/);
          const search = publicPage.getByRole("searchbox", { name: "Find a command", exact: true });
          const rows = publicPage.locator(".command-directory tbody tr");
          await expect(rows).toHaveCount(5);
          const count = publicPage.locator(".command-directory-count[aria-live='polite']");
          await expect(count).toHaveText("5 of 5 commands");
          await search.fill("streamuptime");
          await expect(rows).toHaveCount(1);
          await expect(rows.first().locator("code")).toHaveText("!streamuptime");
          await search.fill("OS-reported");
          await expect(rows).toHaveCount(1);
          await expect(rows.first().locator("code")).toHaveText("!serveruptime");
          await search.fill("no-command-matches-this");
          await expect(publicPage.getByRole("heading", { name: "No matching commands", exact: true })).toBeVisible();
          await expect(rows).toHaveCount(0);
          await expect(count).toHaveText("0 of 5 commands");
          await publicPage.getByRole("button", { name: "Clear search", exact: true }).click();
          await expect(search).toHaveValue("");
          await expect(search).toBeFocused();
          await expect(rows).toHaveCount(5);
          if (width === 1440) {
            await publicContext.grantPermissions(["clipboard-read", "clipboard-write"]);
            await publicPage.getByRole("button", { name: "Copy !uptime", exact: true }).click();
            await expect(publicPage.getByRole("status").filter({ hasText: "Copied !uptime." })).toBeVisible();
            expect(await publicPage.evaluate(() => navigator.clipboard.readText())).toBe("!uptime");
            const originalWriteText = await publicPage.evaluateHandle(() => navigator.clipboard.writeText);
            try {
              await publicPage.evaluate(() => { navigator.clipboard.writeText = async () => { throw new DOMException("Clipboard permission denied", "NotAllowedError"); }; });
              await publicPage.getByRole("button", { name: "Copy !uptime", exact: true }).click();
              await expect(publicPage.locator(".command-directory").getByRole("alert")).toHaveText("Automatic copying is unavailable. Select the command below and copy it.");
              const fallback = publicPage.getByRole("textbox", { name: "Command to copy", exact: true });
              await expect(fallback).toHaveValue("!uptime");
              await expect(fallback).toHaveAttribute("readonly", "");
              await expect(fallback).toBeFocused();
              expect(await fallback.evaluate((input: HTMLInputElement) => ({ start: input.selectionStart, end: input.selectionEnd }))).toEqual({ start: 0, end: "!uptime".length });
              await snapshot(publicPage, info, "gallery-dark-desktop-command-copy-fallback", false);
            } finally {
              await publicPage.evaluate((writeText) => { navigator.clipboard.writeText = writeText; }, originalWriteText);
              await originalWriteText.dispose();
            }
            await publicPage.getByRole("button", { name: "Copy !uptime", exact: true }).click();
            await expect(publicPage.locator(".command-directory").getByRole("alert")).toHaveCount(0);
            await expect(publicPage.getByRole("status").filter({ hasText: "Copied !uptime." })).toBeVisible();
          }
          const publicSections = publicPage.getByRole("navigation", { name: "Community page sections", exact: true });
          const commands = publicSections.getByRole("link", { name: "Commands", exact: true });
          await expect(commands).toHaveAttribute("href", "#commands");
          await commands.focus();
          await commands.press("Enter");
          await expect(publicPage).toHaveURL(/\/channel#commands$/);
          await expect(publicPage.getByRole("heading", { name: "Chat commands", exact: true })).toBeInViewport();
          await publicPage.evaluate(() => window.scrollTo(0, 0));
        }
        if (path === "/privacy" || path === "/terms") {
          await legalContents(publicPage, width === 390, path === "/privacy");
          await snapshot(publicPage, info, `${prefix}-${slug}-anchor`, false);
          await publicPage.evaluate(() => window.scrollTo(0, 0));
          if (width === 390) await snapshot(publicPage, info, `${prefix}-${slug}-contents-open`, false);
        }
        await snapshot(publicPage, info, `${prefix}-${slug}-viewport`, false);
        if (path !== "/offline.html") await snapshot(publicPage, info, `${prefix}-${slug}`);
        if (path === "/login") {
          const cookie = publicPage.getByRole("region", { name: "Cookies and browser storage", exact: true });
          await cookie.scrollIntoViewIfNeeded();
          await snapshot(publicPage, info, `${prefix}-cookies`, false);
        }
      }
    }
    expect(errors).toEqual([]);
  } finally {
    try {
      await visibility.update(visibility.original);
      expect((await publicContext.request.get("/channel")).status()).toBe(visibility.original ? 200 : 404);
    } finally { await publicContext.close(); }
  }
});
