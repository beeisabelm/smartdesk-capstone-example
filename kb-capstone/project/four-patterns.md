---
title: The four agentic patterns and which project uses which
category: project
tags: [how many projects, six projects, choose a project, pick a project, options, pattern, patterns, router, specialists, gated pipeline, answer or escalate, distributed, critic, supervisor, a2a, mcp, hitl, pick]
updated: 2026-12-12
---
# The four agentic patterns and which project uses which

## How many projects can I pick from?
Six projects, plus the option of your own idea — seven choices in all. The six are #1 Finnie (finance assistant), #2 ContentBlitz (content marketing), #3 Call Center Intelligence, #4 Multi-Agent Customer Support, #5 SmartDesk AI (help desk), #6 Multi-Agent Creative Studio. Each is one of four patterns below; your own idea should also map to one of them. You pick one project (or one idea), not several.

## Pick a pattern first, then a project
Pick a pattern first, then a project. Choose the shape you want to be able to explain in an interview or to your sponsor; the project is the worked example.

## Pattern A — Router + specialists (projects #1 Finnie, #2 ContentBlitz, #4 Customer Support)
One front-door agent sends each request to the right specialist agent, each with its own tools; a human check before anything sensitive. You focus on routing, tool design, grounding answers in data, pausing for a human. Where it gets hard: a request sent to the wrong specialist; a specialist answering from memory instead of the data; resuming cleanly after the human pause.

## Pattern B — Gated pipeline (project #3 Call Center)
Fixed steps in a fixed order with checks between them; the model never gets the final say on a score. You focus on typed contracts between steps, security steps (PII, injection), deterministic scoring, testing at scale. Where it gets hard: keeping every step's output to a strict contract; computing the score in code (the model only grades items); testing without calling the model.

## Pattern C — Answer-or-escalate (project #5 SmartDesk, and most own ideas)
One agent answers from your documents, knows when it cannot, and takes a real action (files a ticket) after you confirm. You focus on retrieval quality, confidence logic, a real external integration, human-in-the-loop. Where it gets hard: deciding when the agent does not know (the confidence rule); a real integration, including real failures; resuming after the confirmation.

## Pattern D — Distributed team + reviewer (project #6 Creative Studio)
Independent agent services that call each other, a critic that sends work back, deployed to a cloud. You focus on agent protocols (A2A, MCP), cloud deployment, machine-readable outputs, retries. Where it gets hard: cloud setup and permissions; a Critic whose verdict has to stay machine-readable; retries when a service times out.
