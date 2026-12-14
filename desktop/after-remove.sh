#!/bin/bash
rm -f /usr/bin/forensic-investigation
if [ -f /etc/apparmor.d/forensic-investigation ]; then
  apparmor_parser -R /etc/apparmor.d/forensic-investigation 2>/dev/null || true
  rm -f /etc/apparmor.d/forensic-investigation
fi
