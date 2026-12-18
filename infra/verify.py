"""Verify a deployed demo with disposable fictional shifts. Never print tokens or codes."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import uuid

import boto3
from botocore.auth import SigV4Auth
from botocore.awsrequest import AWSRequest
import requests


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def private_api(session, url):
    url += "/demo?role=volunteer"
    headers = {"Content-Type": "application/json"}
    denied = requests.post(url, headers=headers, data="{}", timeout=20)
    require(denied.status_code in (401, 403), f"Unexpected unsigned response: {denied.status_code}")
    request = AWSRequest(method="POST", url=url, data="{}", headers=headers)
    credentials = session.get_credentials().get_frozen_credentials()
    SigV4Auth(credentials, "execute-api", session.region_name).add_auth(request)
    response = requests.post(url, headers=dict(request.headers), data="{}", timeout=20, allow_redirects=False)
    require(response.status_code == 200 and response.json().get("token"), f"Signed launch: {response.status_code}")
    print("IAM gateway: unsigned request denied and SigV4 launch accepted.")


def public_api(base):
    client = requests.Session()
    url = base + "/api/v1"

    def launch(role):
        result = client.post(url + "/demo", params={"role": role}, json={}, timeout=20)
        result.raise_for_status()
        return {"Authorization": "Bearer " + result.json()["token"]}

    volunteer = launch("volunteer")
    cookie = client.cookies["shift"]
    no_cookie = requests.get(url + "/shift", headers=volunteer, timeout=20)
    require(no_cookie.status_code == 401, "A tab token alone loaded a shift")

    def command(auth, data, key=None):
        return requests.post(url + "/commands", cookies={"shift": cookie}, timeout=20, json=data,
                             headers={**auth, "Idempotency-Key": key or uuid.uuid4().hex})

    ask = {"action": "ask", "size": 3, "origin": "stadium", "site": "B", "family": True, "access": True}
    for _ in range(2):
        command(volunteer, ask).raise_for_status()
    approve = {"action": "accept", "id": "PN-001", "version": 1}
    require(command(volunteer, approve).status_code == 403, "Expected a Cedar denial")
    caretaker = launch("B")
    keys = [uuid.uuid4().hex, uuid.uuid4().hex]

    def accept(i):
        return command(caretaker, {**approve, "id": f"PN-00{i+1}"}, keys[i]).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(accept, (0, 1)))
    require(sorted(statuses) == [200, 409], f"Unexpected approval statuses: {statuses}")
    require(accept(statuses.index(200)) == 200, "Winning approval retry failed")
    snapshot = client.get(url + "/shift", headers=volunteer, timeout=20).json()
    site = snapshot["sites"]["B"]
    require((site["free"], site["held"]) == (0, 3), "Incorrect inventory after approval retry")
    held, = [case for case in snapshot["cases"] if case["state"] == "HELD"]
    command(caretaker, {"action": "arrive", "id": held["id"], "version": held["version"],
                        "code": held["code"]}).raise_for_status()
    print("Public gateway: scoped access, Cedar denial, two competing approvals, retry and arrival passed.")
    # Leave one request untouched so a later check can distinguish scheduled
    # expiry from the read-time expiration performed by GET /shift.
    pending = command(volunteer, {**ask, "site": "C"})
    pending.raise_for_status()
    api_id = base.split("//")[1].split(".")[0]
    return hashlib.sha256(f"demo:{api_id}:{cookie}".encode()).hexdigest()


def verify_expiry(session, stack, key):
    table = session.client("cloudformation").describe_stack_resource(
        StackName=stack, LogicalResourceId="Shifts")["StackResourceDetail"]["PhysicalResourceId"]
    item = session.client("dynamodb").get_item(
        TableName=table, Key={"id": {"S": key}}, ConsistentRead=True)["Item"]
    case = json.loads(item["data"]["B"])["Cases"]["PN-003"]
    require(case["state"] == "OPEN" and case["events"][-1]["label"] == "No reply in 90 seconds"
            and "due" not in item, "Scheduled expiry has not yet been recorded")
    print("Scheduled expiry verified directly in DynamoDB, without an intervening shift read.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--stack", default="panaah-winter")
    parser.add_argument("--profile", default="panaah")
    parser.add_argument("--region", default="ap-south-1")
    parser.add_argument("--check-expiry", help="Check the disposable fixture from a prior run")
    args = parser.parse_args()
    session = boto3.Session(profile_name=args.profile, region_name=args.region)
    if args.check_expiry:
        verify_expiry(session, args.stack, args.check_expiry)
    else:
        stack = session.client("cloudformation").describe_stacks(StackName=args.stack)["Stacks"][0]
        outputs = {v["OutputKey"]: v["OutputValue"] for v in stack["Outputs"]}
        private_api(session, outputs["ApiBase"])
        fixture = public_api(outputs["DemoUrl"])
        print("After the deadline and next scheduler invocation, repeat with --check-expiry", fixture)
