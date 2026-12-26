import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import Uitleg from "../components/shared/Uitleg";
import { BEGRIPPEN } from "../lib/begrippen";

const bronnen = import.meta.glob("../components/**/*.jsx", { query: "?raw", import: "default", eager: true });

describe("Uitleg", () => {
  it("toont de gevraagde begrippen in een ingeklapt blok", () => {
    const { container } = render(<Uitleg begrippen={["hrv", "rpe"]} />);
    expect(container.querySelector("details").open).toBe(false);
    expect(screen.getByText(BEGRIPPEN.hrv[1])).toBeInTheDocument();
    expect(container.querySelectorAll("dt")).toHaveLength(2);
  });

  it("gebruikt op elk scherm alleen begrippen die bestaan", () => {
    const gebruikt = Object.values(bronnen).flatMap((bron) =>
      [...bron.matchAll(/<Uitleg[^>]*begrippen=\{\[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/"(\w+)"/g)].map((x) => x[1])));
    expect(gebruikt.length).toBeGreaterThan(30);
    expect(gebruikt.filter((id) => !BEGRIPPEN[id])).toEqual([]);
  });
});
