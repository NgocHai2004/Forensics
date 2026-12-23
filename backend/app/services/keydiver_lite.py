"""KeyDiver-lite: brute 4-6 chữ số PIN -> derive key FBE/SQLCipher (whatsapp crypt14/16, Zalo).
Không cần hashcat: hashlib.pbkdf2_hmac + cryptography AES. Oxy keydiver.exe thay bằng Python."""

from __future__ import annotations
import hashlib
from pathlib import Path

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes


def _derive(pin: str, salt: bytes, iters: int, keylen: int = 32, hashname: str = "sha256") -> bytes:
    return hashlib.pbkdf2_hmac(hashname, pin.encode(), salt, iters, dklen=keylen)


def _try_pin(pin: str, salt: bytes, iters: int, iv: bytes, ct: bytes, tag: bytes = b"") -> bool:
    """AES-256-GCM: PIN đúng -> decrypt không raise + (tag khớp nếu có)."""
    try:
        key = _derive(pin, salt, iters)
        if len(ct) < 16:
            return False
        if tag:
            dec = Cipher(algorithms.AES(key), modes.GCM(iv[:12], tag)).decryptor()
            dec.authenticate_additional_data(None)
            dec.update(iv[12:] if len(iv) > 12 else b"")
            # GCM: dùng update trước, finalize cuối
        else:
            dec = Cipher(algorithms.AES(key), modes.CBC(iv[:16])).decryptor()
        dec.update(ct)
        dec.finalize()
        return True
    except Exception:
        return False


def find_pin(
    salt: bytes,
    iv: bytes,
    ct: bytes,
    tag: bytes = b"",
    iters: int = 100_000,
    min_pin: int = 4,
    max_pin: int = 6,
    salt_len: int = 16,
) -> str | None:
    """Brute PIN 4..max_pin chữ số; trả PIN đầu tiên khớp AES-GCM/CBC, hoặc None."""
    if len(salt) < salt_len:
        return None
    salt = salt[:salt_len]
    for n in range(min_pin, max_pin + 1):
        # itertools.product không import -> sinh dãy
        base = "0" * n
        for i in range(10 ** n):
            pin = base[:-1] + str(i % 10) if n == 1 else _pad(i, n)
            if _try_pin(pin, salt, iters, iv, ct, tag):
                return pin
    return None


def _pad(i: int, n: int) -> str:
    return str(i).zfill(n)[-n:]


def derive_pin_key(key_file: bytes, iters: int = 100_000) -> bytes | None:
    """Whatsapp crypt14/16: key file 158 byte = [prefix 46B | salt 32B | iv 16B | sig 64B].
    Salt->PBKDF2(password=key_file[-32:], salt) = aes_key 32B. Trả None nếu <58B."""
    if len(key_file) < 58:
        return None
    salt = key_file[46:46 + 32]
    if len(salt) < 32:
        return None
    # PBKDF2: password là 32-byte cuối, salt là 32-byte từ offset 46
    return _derive(key_file[-32:].decode("latin-1"), salt, iters, keylen=32)
