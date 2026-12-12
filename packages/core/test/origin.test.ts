import { describe, it, expect } from "vitest";
import { apiOrigin } from "../src/documents.js";

describe("download link origin", () => {
  it("an empty setting falls back to an ABSOLUTE url (a relative one 404s on the web app: fresh-install regression)", () => {
    expect(apiOrigin("", undefined, 4000)).toBe("http://localhost:4000");
    expect(apiOrigin(undefined, "", 4000)).toBe("http://localhost:4000");
  });
  it("prefers the explicit setting, then the platform url, and strips a trailing slash", () => {
    expect(apiOrigin("https://api.example.com/", "https://x.onrender.com", 4000)).toBe("https://api.example.com");
    expect(apiOrigin("", "https://x.onrender.com", 4000)).toBe("https://x.onrender.com");
  });
});
