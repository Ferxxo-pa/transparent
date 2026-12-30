#!/usr/bin/env python3
"""Local runtime-config stand-in for staging-deploy tests. Not used in production."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
import sys

STORE = os.environ["STAGING_SIM_STORE"]
ANON = os.environ["SUPABASE_ANON_KEY"]


def read(name: str) -> str:
    path = os.path.join(STORE, name)
    if not os.path.exists(path):
        return ""
    with open(path, encoding="utf-8") as handle:
        return handle.read()


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self._serve()

    def do_POST(self):
        self._serve()

    def _serve(self):
        auth = self.headers.get("Authorization", "")
        apikey = self.headers.get("apikey", "")
        if auth != f"Bearer {ANON}" and apikey != ANON:
            self.send_response(401)
            self.end_headers()
            self.wfile.write(b'{"error":"unauthorized"}')
            return
        body = {
            "ok": True,
            "network": os.environ.get("STAGING_SIM_HEALTH_NETWORK", read("SOLANA_NETWORK")),
            "chainEnabled": read("POWERUP_CHAIN_ENABLED") == "true",
            "fixtureEnabled": read("POWERUP_LOCAL_FIXTURE") == "true",
            "payerConfigured": bool(read("SOLANA_DEVNET_PAYER_SECRET")),
            "collectionConfigured": bool(read("POWERUP_COLLECTION")),
            "sponsorConfigured": bool(read("SOLANA_SPONSOR_PUBKEY")),
            "privyConfigured": bool(read("PRIVY_APP_ID") and read("PRIVY_APP_SECRET")),
            "rpcConfigured": bool(read("SOLANA_RPC")),
            "ntagConfigured": bool(read("NTAG424_SDM_META_KEY") and read("NTAG424_MASTER_KEY_1")),
            "originsConfigured": bool(read("ALLOWED_ORIGINS")),
        }
        if os.environ.get("STAGING_SIM_HEALTH_LEAK") == "1":
            body["SOLANA_DEVNET_PAYER_SECRET"] = "leaked"
        payload = json.dumps(body).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, format, *args):
        return


def main() -> None:
    server = HTTPServer(("127.0.0.1", 0), Handler)
    sys.stdout.write(str(server.server_address[1]) + "\n")
    sys.stdout.flush()
    server.serve_forever()


if __name__ == "__main__":
    main()
