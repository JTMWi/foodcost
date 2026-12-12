import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecordGate, useRecord } from "@foodcost/ui";

afterEach(cleanup);

function Screen({ load, id }: { load: (() => Promise<string>) | null; id: string }) {
  const rec = useRecord(load, id);
  return <RecordGate record={rec}>{(v) => <form aria-label="Edit">{v ?? "new"}</form>}</RecordGate>;
}

describe("a record loaded before it is edited", () => {
  it("shows nothing to edit while loading, then the form", async () => {
    let done: (v: string) => void = () => {};
    render(<Screen id="a" load={() => new Promise<string>((r) => (done = r))} />);
    expect(screen.getByRole("status").textContent).toBe("Loading…");
    expect(screen.queryByRole("form")).toBeNull();
    done("Soup");
    expect((await screen.findByRole("form")).textContent).toBe("Soup");
  });

  it("says why it failed, offers Try again and no form, and loads on the second go", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("No signal.")).mockResolvedValueOnce("Soup");
    render(<Screen id="a" load={load} />);
    expect((await screen.findByRole("alert")).textContent).toBe("This could not be loaded: No signal. Nothing has been changed.");
    expect(screen.queryByRole("form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByRole("form")).textContent).toBe("Soup");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("is ready at once for a new record, without asking for anything", () => {
    render(<Screen id="new" load={null} />);
    expect(screen.getByRole("form").textContent).toBe("new");
  });

  it("ignores an answer that arrives after the screen moved on to another record", async () => {
    const answers: Record<string, (v: string) => void> = {};
    const loadOf = (id: string) => () => new Promise<string>((r) => (answers[id] = r));
    function Pair() {
      const [id, setId] = useState("a");
      return (
        <>
          <button onClick={() => setId("b")}>Next</button>
          <Screen id={id} load={loadOf(id)} />
        </>
      );
    }
    render(<Pair />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(answers.b).toBeDefined());
    answers.a!("Old record");
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("form")).toBeNull();
    answers.b!("New record");
    expect((await screen.findByRole("form")).textContent).toBe("New record");
  });
});
