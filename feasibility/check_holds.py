"""Run a synthetic capacity test against a disposable DynamoDB Local instance.

Requires Python 3, boto3, Java 17+, and the unpacked AWS DynamoDB Local jar.
Usage: python check_holds.py /path/to/DynamoDBLocal.jar
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import socket
import subprocess
import sys
from threading import Barrier
from time import monotonic, sleep
from uuid import uuid4

import boto3
from botocore.config import Config


TABLE = "DemoHolds"


def key(name):
    return {"pk": {"S": name}}


def run(db):
    db.create_table(TableName=TABLE, BillingMode="PAY_PER_REQUEST",
                    AttributeDefinitions=[{"AttributeName": "pk", "AttributeType": "S"}],
                    KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}])

    def seed(site):
        db.put_item(TableName=TABLE, Item={**key(site), "available": {"N": "3"}})

    def read(pk):
        return db.get_item(TableName=TABLE, Key=key(pk), ConsistentRead=True)["Item"]

    def commit(actions):
        try:
            db.transact_write_items(TransactItems=actions)
            return True
        except db.exceptions.TransactionCanceledException as exc:
            reasons = {r["Code"] for r in exc.response.get("CancellationReasons", [])}
            if "ConditionalCheckFailed" not in reasons or reasons - {"None", "ConditionalCheckFailed"}:
                raise
            return False

    def hold(site, request):
        return commit([
            {"Update": {"TableName": TABLE, "Key": key(site),
                        "ConditionExpression": "available >= :n",
                        "UpdateExpression": "SET available = available - :n",
                        "ExpressionAttributeValues": {":n": {"N": "3"}}}},
            {"Put": {"TableName": TABLE, "ConditionExpression": "attribute_not_exists(pk)",
                     "Item": {**key(request), "site": {"S": site}, "phase": {"S": "HELD"},
                              "expiresAt": {"N": "100"}}}},
        ])

    def finish(request, now, admit):
        # Synthetic clock. A late expiry cannot release an already admitted group.
        site = read(request)["site"]["S"]
        comparison = ">" if admit else "<="
        actions = [{"Update": {
            "TableName": TABLE, "Key": key(request),
            "ConditionExpression": f"phase = :held AND expiresAt {comparison} :now",
            "UpdateExpression": "SET phase = :next",
            "ExpressionAttributeValues": {
                ":held": {"S": "HELD"}, ":now": {"N": str(now)},
                ":next": {"S": "ADMITTED" if admit else "EXPIRED"},
            },
        }}]
        if not admit:
            actions.append({"Update": {"TableName": TABLE, "Key": key(site),
                                       "UpdateExpression": "SET available = available + :n",
                                       "ExpressionAttributeValues": {":n": {"N": "3"}}}})
        return commit(actions)

    def race(pairs):
        barrier = Barrier(len(pairs), timeout=10)

        def attempt(pair):
            barrier.wait()
            return hold(*pair)

        with ThreadPoolExecutor(max_workers=len(pairs)) as pool:
            results = list(pool.map(attempt, pairs))
        assert sum(results) == 1, results
        return pairs[results.index(True)]

    for i in range(10):
        site = f"shelter-{i}"
        seed(site)
        _, request = race([(site, str(uuid4())) for _ in range(20)])
        assert read(site)["available"]["N"] == "0"
        if i % 2:
            assert finish(request, 99, admit=True)
            assert not finish(request, 100, admit=False)
            assert read(site)["available"]["N"] == "0"
        else:
            assert not finish(request, 99, admit=False)
            assert not finish(request, 100, admit=True)
            assert finish(request, 100, admit=False)
            assert not finish(request, 101, admit=False)
            assert read(site)["available"]["N"] == "3"
            assert not hold(site, request)
            assert hold(site, str(uuid4()))
    print("PASS: 10 races x 20 requests for 3 places; one group of 3 accepted each time.")
    print("PASS: check-in before deadline, late check-in blocked, release exactly once, reuse.")

    seed("A")
    seed("B")
    race([("A", "same-request"), ("B", "same-request")])
    assert sorted(read(k)["available"]["N"] for k in ("A", "B")) == ["0", "3"]
    print("PASS: same request submitted to two shelters held places at only one.")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without -O so test assertions are enabled")
    jar = Path(sys.argv[1]).resolve(strict=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    server = subprocess.Popen(
        ["java", "-Djava.library.path=./DynamoDBLocal_lib", "-jar", jar.name,
         "-inMemory", "-sharedDb", "-disableTelemetry", "-port", str(port)],
        cwd=jar.parent,
    )
    try:
        deadline = monotonic() + 15
        while True:
            if server.poll() is not None:
                raise RuntimeError("DynamoDB Local exited during startup")
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=1):
                    break
            except OSError:
                if monotonic() >= deadline:
                    raise TimeoutError("DynamoDB Local did not start within 15 seconds")
                sleep(0.1)
        client = boto3.client(
            "dynamodb", endpoint_url=f"http://127.0.0.1:{port}", region_name="ap-south-1",
            aws_access_key_id="local", aws_secret_access_key="local",
            config=Config(max_pool_connections=24, proxies={},
                          retries={"mode": "standard", "max_attempts": 7}),
        )
        run(client)
    finally:
        server.terminate()
        server.wait(timeout=10)
