"""Password hashing and username validation helpers."""
import hashlib
import hmac
import re

USERNAME_RE = re.compile(r"[a-z0-9._-]{3,32}")


def pw_hash(pw: str, salt: bytes) -> str:
    return salt.hex() + ":" + hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1).hex()


def verify_password(pw: str, stored_hash: str) -> bool:
    salt_hex = stored_hash.partition(":")[0]
    return hmac.compare_digest(stored_hash, pw_hash(pw, bytes.fromhex(salt_hex)))
