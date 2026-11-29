"""Acquisition and extraction services grouped by device type (iOS, Android, USB/disk)."""
from . import android, common, ios, records, usb

__all__ = ["android", "common", "ios", "records", "usb"]
