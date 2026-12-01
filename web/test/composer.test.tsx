// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Composer } from "../src/components/Composer.tsx";

afterEach(cleanup);

const setup = (onSend = vi.fn(async () => {})) => {
  render(<Composer onSend={onSend} />);
  const box = screen.getByLabelText("message") as HTMLTextAreaElement;
  const type = (value: string) => fireEvent.change(box, { target: { value } });
  return { onSend, box, type };
};

describe("Composer", () => {
  it("sends on Enter once and clears", async () => {
    const { onSend, box, type } = setup();
    type("hello");
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith("hello");
    expect(box.value).toBe("");
  });

  it("does not send on Shift+Enter, so the textarea adds the newline", async () => {
    const { onSend, box, type } = setup();
    type("line one");
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      box.dispatchEvent(event);
    });
    expect(onSend).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("does not send while an input method is composing", async () => {
    const { onSend, box, type } = setup();
    type("にほん");
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("does not send empty or blank text", async () => {
    const { onSend, box, type } = setup();
    type("   \n ");
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("keeps the text when sending fails", async () => {
    const { box, type } = setup(
      vi.fn(async () => Promise.reject(new Error("down"))),
    );
    type("retry me");
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(box.value).toBe("retry me");
  });
});
