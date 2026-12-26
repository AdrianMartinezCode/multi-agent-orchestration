import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { askedOf, questionOf } from "../tasks.ts";
import type { Task } from "../wire.ts";
import { Composer } from "./Composer.tsx";
import { Markdown } from "./Markdown.tsx";
import { Avatar, ignoreDoubleClick } from "./ui.tsx";

/** A task that waits for the human's answer, with a `task` chip and a link to it (ADR 0111). */
export function TaskQuestionCard({
  task,
  onAnswer,
  onOpen,
}: {
  task: Task;
  onAnswer: (id: string, message: string, asked?: number) => Promise<void>;
  onOpen: (id: string) => void;
}) {
  const [tries, setTries] = useState(0);
  // The reading wanted now: the task may have asked again since the last one.
  const want = `${task.id} ${task.updatedAt} ${tries}`;
  const [read, setRead] = useState<{
    of: string;
    question?: string;
    asked?: number;
    failed?: boolean;
  }>();
  useEffect(() => {
    let live = true;
    api.task(task.id).then(
      ({ events }) => {
        const question = questionOf(events);
        const asked = askedOf(events);
        if (!live) return;
        setRead({
          of: want,
          ...(question !== undefined && { question }),
          ...(asked !== undefined && { asked }),
        });
      },
      () => live && setRead({ of: want, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [task.id, want]);
  // An older reading is never shown, nor answered.
  const now = read?.of === want ? read : undefined;
  return (
    <section
      className="card needs question"
      aria-label={`question from ${task.agent}'s task`}
      onClickCapture={ignoreDoubleClick}
    >
      <h4 className="card-head" tabIndex={-1}>
        <Avatar id={task.agent} />
        <span>
          <b>{task.agent}</b> asks
        </span>
        <span className="badge b-warn">task</span>
      </h4>
      {now?.question !== undefined && <Markdown text={now.question} />}
      {now?.failed && (
        <p className="run-error" role="status">
          The question did not load.{" "}
          <button
            type="button"
            className="linkish"
            onClick={() => setTries((n) => n + 1)}
          >
            Retry
          </button>
        </p>
      )}
      <Composer
        draftKey={`task:${task.id}`}
        label={`answer to ${task.agent}`}
        placeholder="Answer, then Enter"
        blocked={now?.asked === undefined}
        question={now?.asked}
        onSend={(text) => onAnswer(task.id, text, now?.asked)}
      />
      <div className="card-foot">
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => onOpen(task.id)}
        >
          Open task
        </button>
      </div>
    </section>
  );
}
