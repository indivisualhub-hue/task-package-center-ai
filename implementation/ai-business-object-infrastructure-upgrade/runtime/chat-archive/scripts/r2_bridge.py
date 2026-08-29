#!/usr/bin/env python3
from __future__ import annotations

import base64
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

import boto3
from botocore.exceptions import ClientError

SERVICE = "com.indivisual.cloudflare.r2.indivisual-internal-assets.20260819"
ACCOUNT_ID = "73eac7b1bf5c4a0a7e23f31e370f3d3a"
BUCKET = "indivisual-internal-assets"
ENDPOINT = f"https://{ACCOUNT_ID}.r2.cloudflarestorage.com"
KEY_PREFIX = "middle-platform/conversations/"
ACCOUNTS = {"access_key_id", "secret_access_key", "account_id", "jurisdiction", "bucket_name", "endpoint"}


def fail(code: str) -> None:
    print(json.dumps({"ok": False, "code": code}, sort_keys=True))
    raise SystemExit(1)


def credentials() -> dict[str, str]:
    broker = Path(__file__).with_name("noecho-r2-keychain-broker.swift")
    result = subprocess.run(
        ["/usr/bin/swift", str(broker), "read", SERVICE],
        check=False,
        capture_output=True,
        text=True,
        timeout=90,
    )
    if result.returncode != 0:
        fail("r2_keychain_read_failed")
    try:
        bundle = json.loads(result.stdout)
    except json.JSONDecodeError:
        fail("r2_keychain_response_invalid")
    if not isinstance(bundle, dict) or set(bundle) != ACCOUNTS:
        fail("r2_keychain_bundle_invalid")
    if bundle["account_id"] != ACCOUNT_ID or bundle["bucket_name"] != BUCKET or bundle["endpoint"] != ENDPOINT:
        fail("r2_identity_mismatch")
    if not re.fullmatch(r"[a-f0-9]{32}", bundle["access_key_id"], re.I):
        fail("r2_access_key_invalid")
    if not re.fullmatch(r"[a-f0-9]{64}", bundle["secret_access_key"], re.I):
        fail("r2_secret_invalid")
    return bundle


def client(bundle: dict[str, str]):
    return boto3.client(
        "s3",
        endpoint_url=bundle["endpoint"],
        aws_access_key_id=bundle["access_key_id"],
        aws_secret_access_key=bundle["secret_access_key"],
        region_name="auto",
    )


def validate_key(value: object) -> str:
    if not isinstance(value, str) or not value.startswith(KEY_PREFIX) or ".." in value or len(value) > 900:
        fail("r2_object_key_rejected")
    return value


def absent(storage, key: str) -> bool:
    try:
        storage.head_object(Bucket=BUCKET, Key=key)
    except ClientError as exc:
        code = str(exc.response.get("Error", {}).get("Code", ""))
        if code in {"404", "NoSuchKey", "NotFound"}:
            return True
        raise
    return False


def main() -> None:
    try:
        request = json.loads(sys.stdin.read())
    except json.JSONDecodeError:
        fail("r2_request_invalid")
    if not isinstance(request, dict):
        fail("r2_request_invalid")
    operation = request.get("operation")
    key = validate_key(request.get("key"))
    storage = client(credentials())

    if operation == "put_if_absent":
        if not absent(storage, key):
            head = storage.head_object(Bucket=BUCKET, Key=key)
            expected = request.get("sha256")
            existing = head.get("Metadata", {}).get("sha256")
            if existing != expected or int(head.get("ContentLength", -1)) != int(request.get("bytes", -2)):
                fail("r2_identity_conflict")
            print(json.dumps({"ok": True, "created": False, "key": key, "bytes": int(head["ContentLength"]), "sha256": existing}, sort_keys=True))
            return
        try:
            body = base64.b64decode(request.get("body_base64", ""), validate=True)
        except Exception:
            fail("r2_body_invalid")
        digest = hashlib.sha256(body).hexdigest()
        if digest != request.get("sha256") or len(body) != request.get("bytes") or len(body) > 10 * 1024 * 1024:
            fail("r2_body_contract_mismatch")
        storage.put_object(
            Bucket=BUCKET,
            Key=key,
            Body=body,
            ContentType=str(request.get("mime") or "application/octet-stream"),
            Metadata={
                "sha256": digest,
                "data-type": "formal" if request.get("data_type") == "正式记录" else "test",
            },
        )
        head = storage.head_object(Bucket=BUCKET, Key=key)
        downloaded = storage.get_object(Bucket=BUCKET, Key=key)["Body"].read()
        if int(head.get("ContentLength", -1)) != len(body) or hashlib.sha256(downloaded).hexdigest() != digest:
            fail("r2_readback_failed")
        print(json.dumps({"ok": True, "created": True, "key": key, "bytes": len(body), "sha256": digest}, sort_keys=True))
        return

    if operation == "verify":
        if absent(storage, key):
            fail("r2_object_missing")
        head = storage.head_object(Bucket=BUCKET, Key=key)
        body = storage.get_object(Bucket=BUCKET, Key=key)["Body"].read()
        digest = hashlib.sha256(body).hexdigest()
        print(json.dumps({"ok": True, "key": key, "bytes": len(body), "sha256": digest, "content_type": head.get("ContentType")}, sort_keys=True))
        return

    if operation == "delete_exact":
        storage.delete_object(Bucket=BUCKET, Key=key)
        listed = storage.list_objects_v2(Bucket=BUCKET, Prefix=key, MaxKeys=5).get("Contents", [])
        exact = [item for item in listed if item.get("Key") == key]
        if not absent(storage, key) or exact:
            fail("r2_delete_readback_failed")
        print(json.dumps({"ok": True, "deleted": True, "terminal_absent": True, "key": key}, sort_keys=True))
        return

    if operation == "verify_absent":
        listed = storage.list_objects_v2(Bucket=BUCKET, Prefix=key, MaxKeys=5).get("Contents", [])
        exact = [item for item in listed if item.get("Key") == key]
        result = absent(storage, key) and not exact
        print(json.dumps({"ok": result, "terminal_absent": result, "key": key}, sort_keys=True))
        if not result:
            raise SystemExit(1)
        return

    fail("r2_operation_not_allowed")


if __name__ == "__main__":
    main()
