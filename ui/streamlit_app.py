"""SmartDesk — a second front end, in Python, on the same backend.

This file never imports LangGraph, the MCP client or the knowledge base. It only speaks HTTP to the Node server:
    POST {SMARTDESK_URL}/api/chat   {"sessionId", "message", "profile"?}  →  {"sessionId", "reply", "sources", "trace", "interrupt"?}
Everything the HTML page can do (sources, reasoning trace, the Yes/No review card for a ticket) is done here with
Streamlit widgets instead. Swap this for Gradio, Slack or React and the agent does not change — that is the point.

Run locally (second terminal, after `npm run web`):
    pip install -r ui/requirements.txt
    streamlit run ui/streamlit_app.py --server.port 8501          # SMARTDESK_URL defaults to http://localhost:8080
  PowerShell, other backend port:  $env:SMARTDESK_URL="http://localhost:8090"; streamlit run ui/streamlit_app.py
On the EC2 box it runs as the `smartdesk-ui` systemd unit on port 8501 (deploy/ec2/smartdesk-ui.service).
"""
import os
import uuid

import requests
import streamlit as st

# Where the Node server is. Local dev: `npm run web` listens on 8080. On the EC2 box the systemd unit sets :80.
API = os.environ.get("SMARTDESK_URL", "http://localhost:8080").rstrip("/")
# Where the *viewer's browser* can reach that server. On the box the backend is 127.0.0.1:80 (internal) while the
# viewer uses http://<public-ip>/ — set SMARTDESK_PUBLIC_URL there; locally the two are the same.
def public_base() -> str:
    """Base URL for links the viewer clicks. SMARTDESK_PUBLIC_URL wins; otherwise the host the viewer used to reach
    this page (the Node server is on port 80 of the same host on the box); locally, the backend URL itself."""
    env = os.environ.get("SMARTDESK_PUBLIC_URL")
    if env:
        return env.rstrip("/")
    try:
        host = st.context.headers.get("Host", "").split(":")[0]
        if host and host not in ("localhost", "127.0.0.1"):
            return f"http://{host}"
    except Exception:  # noqa: BLE001 — older Streamlit without st.context
        pass
    return API


PUBLIC = public_base()
TOKEN = os.environ.get("API_TOKEN")  # optional bearer token, if the server has API_TOKEN set
HEADERS = {"Authorization": f"Bearer {TOKEN}"} if TOKEN else {}

st.set_page_config(page_title="SmartDesk (Streamlit)", page_icon="🛎️", layout="centered")


@st.cache_data(ttl=60)
def profiles():
    r = requests.get(f"{API}/api/profiles", headers=HEADERS, timeout=10)
    r.raise_for_status()
    return r.json()["profiles"]


def ask(message: str) -> dict:
    body = {"sessionId": st.session_state.session_id, "message": message}
    if st.session_state.get("pinned") and not st.session_state.get("started"):
        body["profile"] = st.session_state.pinned
    r = requests.post(f"{API}/api/chat", json=body, headers=HEADERS, timeout=90)
    if r.status_code >= 400:
        raise RuntimeError(r.json().get("error", f"HTTP {r.status_code}"))
    out = r.json()
    st.session_state.session_id = out["sessionId"]
    st.session_state.started = True
    return out


# ---- state ------------------------------------------------------------------------------------------
if "session_id" not in st.session_state:
    st.session_state.session_id = uuid.uuid4().hex[:12]
    st.session_state.messages = []       # [{"role", "text", "sources", "trace", "interrupt"}]
    st.session_state.started = False

# ---- sidebar ----------------------------------------------------------------------------------------
with st.sidebar:
    st.title("SmartDesk")
    st.caption("Streamlit front end · same backend as the HTML page and the terminal")
    st.caption("This client is the chat only. The other pages live on the Node server:")
    st.markdown(" · ".join(f"[{n}]({PUBLIC}{path})" for n, path in [("tickets", "/tickets/"), ("pipeline", "/pipeline"), ("ops", "/ops"), ("studio", "/studio")]))
    try:
        ps = profiles()
        names = [p["name"] for p in ps]
        label = {p["name"]: p["assistantName"] for p in ps}
        choice = st.selectbox("Desk", ["auto"] + names, format_func=lambda n: "Auto-route" if n == "auto" else label[n],
                              disabled=st.session_state.started)
        st.session_state.pinned = None if choice == "auto" else choice
        st.caption("Backend: " + API)
        health = requests.get(f"{API}/ping", headers=HEADERS, timeout=5).json()
        if health.get("status") == "Healthy":
            st.success("Model online")
        else:
            st.error(health.get("reason", "Not ready"))
    except Exception as e:  # noqa: BLE001
        st.error(f"Can't reach the backend: {e}")
        ps = []
    show_trace = st.toggle("Show reasoning", value=False)
    # Join first, caption second: the caption must show the joined id in the same rerun (Streamlit draws top-down).
    join = st.text_input("Join a session (paste the HTML page's id)", key="join_id", disabled=st.session_state.started,
                         help="Paste the id from the HTML chat page and press Enter — before the first message.")
    if join and not st.session_state.started and join.strip() != st.session_state.session_id:
        st.session_state.session_id = join.strip()
        st.rerun()
    st.caption(f"Session id: `{st.session_state.session_id}`")
    if st.button("New chat"):
        for k in ("session_id", "messages", "started", "join_id"):
            st.session_state.pop(k, None)
        st.rerun()

# ---- transcript -------------------------------------------------------------------------------------
st.subheader("Ask the help desk")
if not st.session_state.messages and ps:
    sugg = [s for p in ps if (st.session_state.pinned in (None, p["name"])) for s in p.get("suggestions", [])][:6]
    PER_ROW = 2   # Streamlit buttons clip long labels; two per row keeps the full question readable
    for i in range(0, len(sugg), PER_ROW):
        for c, s in zip(st.columns(PER_ROW), sugg[i:i + PER_ROW]):
            if c.button(s, use_container_width=True, help=s):
                st.session_state.pending = s

for m in st.session_state.messages:
    with st.chat_message("user" if m["role"] == "user" else "assistant"):
        # the server writes board links as a bare "/tickets/" — on :8501 that path is not a page, so point it at the Node server
        st.markdown(m["text"].replace("/tickets/", f"[{PUBLIC}/tickets/]({PUBLIC}/tickets/)"))
        if m["role"] == "bot":
            if m.get("sources"):
                st.caption("📄 " + " · ".join(m["sources"]))
            if show_trace and m.get("trace"):
                st.code("\n".join(m["trace"]), language="text")

# The human-in-the-loop pause: the server returned `interrupt`; the next message resumes the graph.
last = st.session_state.messages[-1] if st.session_state.messages else None
if last and last.get("interrupt") and last["interrupt"].get("ticket"):
    t = last["interrupt"]["ticket"]
    with st.container(border=True):
        st.markdown("**Review before I file it**")
        st.write({"title": t.get("summary"), "category": f'{t.get("category", "")} · {t.get("priority", "")}',
                  "email": last["interrupt"].get("email"), "details": t.get("description")})
        c1, c2 = st.columns(2)
        if c1.button("Yes, file it", type="primary"):
            st.session_state.pending = "yes"
        if c2.button("No, don't"):
            st.session_state.pending = "no"

# ---- composer ---------------------------------------------------------------------------------------
prompt = st.chat_input("Ask a question…") or st.session_state.pop("pending", None)
if prompt:
    st.session_state.messages.append({"role": "user", "text": prompt})
    try:
        with st.spinner("Thinking…"):
            out = ask(prompt)
        text = "Here's what I'd send. Shall I go ahead?" if out.get("interrupt", {}).get("ticket") else out["reply"]
        st.session_state.messages.append({"role": "bot", "text": text, "sources": out.get("sources", []),
                                          "trace": out.get("trace", []), "interrupt": out.get("interrupt")})
    except Exception as e:  # noqa: BLE001
        st.session_state.messages.pop()
        st.error(f"Something went wrong: {e}")
    st.rerun()
