import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { questionOf } from "../tasks.ts";
import type { Task } from "../wire.ts";
import { Composer } from "./Composer.tsx";
import { Markdown } from "./Markdown.tsx";
import { Avatar } from "./ui.tsx";

/** A task that waits for the human's answer, with a `task` chip and a link to it (ADR 0111). */
export function TaskQuestionCard({
  task,
  onAnswer,
  onOpen,
}: {
  task: Task;
  onAnswer: (id: string, message: string) => Promise<void>;
  onOpen: (id: string) => void;
}) {
  const [question, setQuestion] = useState<string>();
  useEffect(() => {
    let live = true;
    api.task(task.id).then(
      (d) => live && setQuestion(questionOf(d.events)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [task.id]);
  return (
    <section
      className="card needs question"
      aria-label={`question from ${task.agent}'s task`}
    >
      <h4 className="card-head" tabIndex={-1}>
        <Avatar id={task.agent} />
        <span>
          <b>{task.agent}</b> asks
        </span>
        <span className="badge b-warn">task</span>
      </h4>
      {question !== undefined && <Markdown text={question} />}
      <Composer
        draftKey={`task:${task.id}`}
        label={`answer to ${task.agent}`}
        placeholder="Answer, then Enter"
        onSend={(text) => onAnswer(task.id, text)}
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
