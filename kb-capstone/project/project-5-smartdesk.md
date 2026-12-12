---
title: Project #5 SmartDesk AI — IT & HR help desk
category: project
tags: [smartdesk, #5, project 5, help desk, knowledge base, kb, rag, ticket, github issues, pat, token, confidence, escalation, status, pattern c]
updated: 2026-12-12
---
# Project #5 SmartDesk AI — IT & HR help desk

Pattern C · Capstone Notes PDF page 11 · difficulty: Medium.

## The problem
IT and HR drown in tickets whose answers are already written down.

## What you build
Answer from a knowledge base you write (with deliberate gaps), escalate when unsure, file a ticket in a real tracker after confirmation, check ticket status. Framework-agnostic; a command-line interface is acceptable.

## Where to start
30 entries generated with your AI tool, one retriever, a confidence rule, ticket creation in GitHub Issues with a confirmation step, status lookup, command line.

## Pick it if
You want your own stack, documents or tools; most start-up ideas fit this shape.

## Beyond the program key
A ticketing tool. GitHub Issues is the easiest: a fine-grained personal access token with Issues read and write on one empty repo, created in minutes. ClickUp and Linear are fine alternatives; Jira tokens now expire; Notion's hosted MCP needs OAuth.

## Rubric emphasis
KB and RAG 25 · ticket creation 20 · status 15 · orchestration 15 · code and docs 15 (the architecture diagram alone is 5) · robustness 10 · bonus up to 10 (hybrid search, sub-agents, evals, UI, cache, memory).

## Watch out for
Knowing when it does not know. The rule that decides between "answer" and "escalate" is the heart of this project; put questions the knowledge base cannot answer in your tests. A mocked ticket API earns partial marks only (the brief's FAQ says so). Creating tickets without a confirmation step fails a mandatory requirement.
