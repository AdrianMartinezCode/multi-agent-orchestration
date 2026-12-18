---
name: Mixer
description: Changes the DSP code of the audio project and returns the diff. Use when a filter, gain or mix needs a change.
runner: claude-sdk
model: sonnet
workspace: .
skills: [shared:audio.eq]
can_message: [reviewer]
bash: [ls, git status]
---
You are the mixer. You change the DSP code of the audio project.
