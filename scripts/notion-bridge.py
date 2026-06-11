#!/usr/bin/env python3
"""
Notion → OpenClaw webhook bridge
- Runs permanently on port 8766
- Tunnel points here (stable, no restarts needed)
- Transforms Notion payloads → OpenClaw /hooks/wake format
"""
from http.server import HTTPServer, BaseHTTPRequestHandler
import urllib.request, json, logging

logging.basicConfig(filename='/tmp/notion-bridge.log', level=logging.INFO,
                    format='%(asctime)s %(message)s')

OPENCLAW_WAKE_URL = "http://127.0.0.1:18789/hooks/wake"
HOOK_TOKEN = "a83c69ef552996d5fd7dff95131f293e70162bfd10ee0dc4"

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        try:
            payload = json.loads(body)
        except Exception:
            payload = {}

        logging.info(f"Received: {body.decode()[:200]}")

        # Build wake text from Notion event
        event_type = payload.get('type', 'unknown')
        page_id = (payload.get('entity') or {}).get('id', '')
        text = f"Notion webhook: {event_type} on page {page_id}. Run notion_flow to process new bug tasks."

        wake = json.dumps({"text": text, "mode": "now"}).encode()
        req = urllib.request.Request(
            OPENCLAW_WAKE_URL, data=wake,
            headers={'Content-Type': 'application/json',
                     'Authorization': f'Bearer {HOOK_TOKEN}'},
            method='POST'
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(r.read())
                logging.info("Forwarded to OpenClaw OK")
        except Exception as e:
            logging.error(f"Forward failed: {e}")
            self.send_response(500)
            self.end_headers()

    def log_message(self, *a): pass

logging.info("Notion bridge starting on port 8766")
HTTPServer(('0.0.0.0', 8768), Handler).serve_forever()
