// Browser flow: signup → upload 3 PDFs → ask → open citation → mobile layout. Needs: `npx playwright install chromium`, API+worker+web running. Screenshots go to tmp/shots/.
import { chromium } from "playwright";
const R = ".", out = "./tmp/shots/";
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
const logs = []; p.on("console", (m) => { if (["error", "warning"].includes(m.type())) logs.push(m.type() + ": " + m.text().slice(0, 5000)); }); p.on("pageerror", (e) => logs.push("PAGEERROR " + e.message.slice(0, 300)));
await p.goto("http://localhost:3000/"); await p.waitForTimeout(1500); await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await p.fill('input[type=email]', `ui${Date.now()}@example.com`); await p.fill('input[type=password]', "correct horse battery"); await p.click('button:has-text("Create account")');
await p.waitForURL("**/app", { timeout: 15000 }); await p.waitForSelector("text=Add a document to begin"); await p.screenshot({ path: out + "2-empty.png" });
await p.setInputFiles('input[type=file]', [R + "/fixtures/msa.pdf", R + "/fixtures/report.pdf", R + "/fixtures/hostile.pdf"]);
await p.waitForTimeout(8000); await p.screenshot({ path: out + "3a.png" }); console.log("LOGS-EARLY", JSON.stringify(logs)); await p.waitForSelector("text=What do you need to know?", { timeout: 40000 }); await p.waitForTimeout(3500); await p.screenshot({ path: out + "3-library.png" });
await p.fill("textarea", "How much notice is needed to terminate for convenience?"); await p.keyboard.press("Enter");
await p.waitForSelector("button.chip", { timeout: 30000 }); await p.waitForTimeout(500); await p.click("button.chip >> nth=0"); await p.waitForTimeout(3500);
await p.screenshot({ path: out + "4-answer.png" });
await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(600); await p.screenshot({ path: out + "5-mobile-evidence.png" });
await p.click('nav >> text=Library'); await p.waitForTimeout(300); await p.screenshot({ path: out + "6-mobile-library.png" });
console.log("LOGS", JSON.stringify(logs, null, 1)); await b.close();
