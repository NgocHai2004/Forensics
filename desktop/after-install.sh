#!/bin/bash
# Ubuntu 24+ chặn user namespace cho người dùng thường (AppArmor): cấp quyền userns riêng cho app, như Chrome làm
ln -sf "/opt/Forensic Investigation/forensic-investigation" /usr/bin/forensic-investigation
chmod 0755 "/opt/Forensic Investigation/chrome-sandbox" || true
if [ -d /etc/apparmor.d ] && grep -qs userns /sys/kernel/security/apparmor/features/policy/permstable32 2>/dev/null || [ -e /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]; then
  cat > /etc/apparmor.d/forensic-investigation <<"P"
abi <abi/4.0>,
include <tunables/global>

profile forensic-investigation "/opt/Forensic Investigation/forensic-investigation" flags=(unconfined) {
  userns,
  include if exists <local/forensic-investigation>
}
P
  apparmor_parser -r /etc/apparmor.d/forensic-investigation 2>/dev/null || true
fi
update-desktop-database /usr/share/applications 2>/dev/null || true
