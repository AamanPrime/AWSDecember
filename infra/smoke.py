"""Run the packaged Go bootstraps against a local Lambda Runtime API stub."""

import base64
import json
import os
import platform
import subprocess
import time
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import boto3
import yaml


BUILD = Path(__file__).resolve().parents[1] / ".aws-sam/build"
ENDPOINT = "http://127.0.0.1:8123"
TABLE = "PanaahSmoke" + uuid.uuid4().hex
REGION = "ap-south-1"


class Runtime(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("Lambda-Runtime-Aws-Request-Id", "test")
        self.send_header("Lambda-Runtime-Deadline-Ms", str(int(time.time() * 1000) + 15000))
        self.end_headers()
        self.wfile.write(json.dumps(self.server.event).encode())

    def do_POST(self):
        if self.headers.get("Transfer-Encoding") == "chunked":
            payload = bytearray()
            while size := int(self.rfile.readline(), 16):
                payload.extend(self.rfile.read(size))
                self.rfile.readline()
            self.rfile.readline()
        else:
            payload = self.rfile.read(int(self.headers["Content-Length"]))
        self.server.result = (self.path, json.loads(payload))
        self.send_response(202)
        self.end_headers()


def invoke(function, event):
    command = [BUILD / function / "bootstrap"]
    if platform.machine() not in ("arm64", "aarch64"):
        command.insert(0, os.environ.get("QEMU", "qemu-aarch64"))
    with HTTPServer(("127.0.0.1", 0), Runtime) as server:
        server.timeout = 15
        server.event = event
        server.result = None
        env = {
            "AWS_LAMBDA_RUNTIME_API": f"127.0.0.1:{server.server_port}",
            "SHIFT_TABLE": TABLE,
            "AWS_REGION": REGION,
            "AWS_EC2_METADATA_DISABLED": "true",
            "AWS_ACCESS_KEY_ID": "local",
            "AWS_SECRET_ACCESS_KEY": "local",
            "AWS_ENDPOINT_URL_DYNAMODB": ENDPOINT,
            "PUBLIC_API_ID": "publictest",
            "PANAAH_ADVICE": "send",
            "PATH": os.environ["PATH"],
            "HOME": "/nonexistent",
        }
        with subprocess.Popen(command, env=env, cwd=BUILD / function) as process:
            try:
                # The bootstrap requests one event, then posts a result or error.
                server.handle_request()
                if server.result is None:
                    server.handle_request()
                if server.result is None:
                    raise TimeoutError(f"{function} did not return a result")
                path, result = server.result
                if not path.endswith("/test/response"):
                    raise RuntimeError(f"{function} returned {path}: {result}")
                return result
            finally:
                process.terminate()


def check(db):
    event = {
        "version": "2.0",
        "rawPath": "/api/v1/demo",
        "rawQueryString": "role=volunteer",
        "requestContext": {"domainName": "local.example", "http": {"method": "POST"}},
        "headers": {"content-type": "application/json"},
        "body": "{}",
    }
    assert invoke("PanaahApi", event)["statusCode"] == 403
    event["requestContext"]["authorizer"] = {"iam": {"userArn": "arn:aws:iam::123456789012:user/demo"}}
    launch = invoke("PanaahApi", event)
    assert launch["statusCode"] == 200 and "Secure" in launch["cookies"][0]
    event["cookies"] = [launch["cookies"][0].split(";")[0]]
    event["headers"]["x-panaah-token"] = json.loads(launch["body"])["token"]
    event["rawPath"] = "/api/v1/commands"
    event["rawQueryString"] = ""
    event["headers"]["idempotency-key"] = uuid.uuid4().hex
    event["body"] = json.dumps({"action": "ask", "site": "B", "origin": "stadium", "size": 3})
    assert invoke("PanaahApi", event)["statusCode"] == 200
    event["headers"]["idempotency-key"] = uuid.uuid4().hex
    event["body"] = json.dumps({"action": "accept", "id": "PN-001", "version": 1})
    assert invoke("PanaahApi", event)["statusCode"] == 403
    print("API bootstrap: missing IAM identity rejected, request created, Cedar denial verified.")

    # Move the fixture's deadline into the past without waiting for a real timeout.
    item, = db.scan(TableName=TABLE, ConsistentRead=True)["Items"]
    shift = json.loads(item["data"]["B"])
    shift["Cases"]["PN-001"]["until"] = 1
    item["data"]["B"] = json.dumps(shift).encode()
    item["due"]["N"] = "1"
    db.put_item(TableName=TABLE, Item=item)
    invoke("PanaahExpiry", {})
    saved = db.get_item(TableName=TABLE, Key={"id": item["id"]}, ConsistentRead=True)["Item"]
    assert "due" not in saved and "queue" not in saved
    assert json.loads(saved["data"]["B"])["Cases"]["PN-001"]["state"] == "OPEN"
    print("Expiry bootstrap: overdue request reopened and removed from the deadline index.")


def check_public():
    event = {
        "version": "2.0",
        "requestContext": {"apiId": "publictest", "domainName": "demo.example", "http": {"method": "GET"}},
        "headers": {},
    }
    notices, = (BUILD / "PanaahApi/web/assets").glob("third-party-*.txt")
    for name in ("", "delhi.webp", "delhi-city.webp", "directory.json", "assets/" + notices.name):
        event["rawPath"] = "/" + name
        result = invoke("PanaahApi", event)
        assert result["statusCode"] == 200 and len(json.dumps(result)) < 6 * 1024 * 1024
        data = base64.b64decode(result["body"]) if result.get("isBase64Encoded") else result["body"].encode()
        assert data == (BUILD / "PanaahApi/web" / (name or "index.html")).read_bytes()
    event["rawPath"] = "/bootstrap"
    assert invoke("PanaahApi", event)["statusCode"] == 404
    event.update(rawPath="/api/v1/demo", rawQueryString="role=volunteer", body="{}")
    event["requestContext"]["http"]["method"] = "POST"
    event["headers"] = {"content-type": "application/json", "origin": "https://other.example"}
    assert invoke("PanaahApi", event)["statusCode"] == 403
    event["headers"]["origin"] = "https://demo.example"
    launch = invoke("PanaahApi", event)
    assert launch["statusCode"] == 200 and "Secure" in launch["cookies"][0]
    event["cookies"] = [launch["cookies"][0].split(";")[0]]
    event["headers"]["authorization"] = "Bearer " + json.loads(launch["body"])["token"]
    drafts = [
        {"draftId": str(i), "origin": origin, "size": size, "family": True, "access": True}
        for i, (origin, size) in enumerate([("ina", 3), ("aiims", 8), ("aiims", 9)])
    ]
    event.update(rawPath="/api/v1/advice", rawQueryString="",
                 body=json.dumps({"shiftVersion": 1, "drafts": drafts}))
    preview = invoke("PanaahApi", event)
    assert preview["statusCode"] == 200
    plan = json.loads(preview["body"])
    assert plan["nearest"]["people"] == 11 and plan["joint"]["people"] == 20
    choice = plan["rows"][0]["joint"]
    assert choice["site"] == "J" and plan["status"] == "OPTIMAL"
    need = {k: v for k, v in drafts[0].items() if k != "draftId"}
    event["headers"]["idempotency-key"] = uuid.uuid4().hex
    event.update(rawPath="/api/v1/commands",
                 body=json.dumps(dict(need, action="askSuggested", site="J", advice=choice["advice"])))
    for _ in range(2):
        result = invoke("PanaahApi", event)
        assert result["statusCode"] == 200
        shift = json.loads(result["body"])
        assert shift["version"] == 2 and len(shift["cases"]) == 1
        assert shift["cases"][0]["state"] == "PENDING" and shift["sites"]["J"]["free"] == 16
    print("Planner bootstrap: 11 vs 20 proposed, one reviewed request, retry preserved inventory.")
    event.update(rawPath="/api/v1/replay", rawQueryString="", body=json.dumps({"run": str(uuid.uuid4()), "step": 0}))
    assert invoke("PanaahApi", event)["statusCode"] == 200
    event["requestContext"]["apiId"] = "other"
    assert invoke("PanaahApi", event)["statusCode"] == 403
    print("Public bootstrap: UI, both maps, directory, origin checks, replay and gateway isolation verified.")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without -O to enable assertions")
    template = yaml.safe_load((BUILD / "template.yaml").read_text())
    schema = template["Resources"]["Shifts"]["Properties"]
    schema.pop("TimeToLiveSpecification")
    db = boto3.client("dynamodb", endpoint_url=ENDPOINT, region_name=REGION,
                      aws_access_key_id="local", aws_secret_access_key="local")
    db.create_table(TableName=TABLE, **schema)
    try:
        check(db)
        check_public()
    finally:
        db.delete_table(TableName=TABLE)
