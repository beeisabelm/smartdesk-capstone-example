---
title: Project #4 Multi-Agent Customer Support
category: project
tags: [customer support, #4, project 4, chinook, supervisor, invoice, identity, interrupt, pause, memory, sql, pattern a, lowest setup]
updated: 2026-12-12
---
# Project #4 Multi-Agent Customer Support

Pattern A · Capstone Notes PDF page 8 · difficulty: Medium-Hard.

## The problem
A music store answers "what rock albums do you have" and "what was on my last invoice" by hand — and the bot must never invent an amount.

## What you build
Supervisor → Music Catalog agent and Invoice agent over the Chinook database; an identity check that pauses the graph before invoices; preference memory; a chat UI.

## Where to start
Supervisor, both agents, the identity pause, tests on the tools. Only the program key is needed — the lowest setup friction of the six (the PDF says so too).

## Pick it if
You want the safest path and a tight brief, then swap in your own database later.

## Beyond the program key
Nothing.

## Rubric emphasis
Architecture 20 · tools and data safety 20 · identity/HITL 15 · prompting 15 · memory 10 · tests 10 · code 10. Fifty-five percent of the grade is routing, parameterised SQL and the identity gate.

## Watch out for
The pause. The identity check interrupts the graph, and resuming must not re-run earlier steps or lose state. Take the customer id from the verified lookup, never from free text — the brief says the bot must never make up data, and showing someone else's invoice fails it. Other mistakes the rubric hunts for: f-string SQL; saving "do you have jazz?" as a preference; overwriting old preferences. The reference repo uses create_react_agent and langgraph-supervisor, both deprecated or unmaintained now — build your supervisor as a node you understand.
