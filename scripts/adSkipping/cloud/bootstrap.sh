#!/bin/bash
# Stable first-boot loader. All release-specific software is supplied by CDK.
set -eu
umask 077
install -d -o root -g root -m 0755 /opt/tincan
cat >/opt/tincan/launch.py <<'PYTHON'
import hashlib
import json
import os
from pathlib import Path
import boto3

root = Path('/opt/tincan')
data = boto3.client('ssm').get_parameter(Name='/tincan/favorites/release')['Parameter']['Value']
release = json.loads(data)
bundle = root / 'release.gz'
def matches():
    return bundle.is_file() and hashlib.sha256(bundle.read_bytes()).hexdigest() == release['sha256']

if not matches():
    staged = root / 'staged.gz'
    boto3.client('s3').download_file(release['bucket'], release['key'], str(staged))
    if hashlib.sha256(staged.read_bytes()).hexdigest() != release['sha256']:
        raise ValueError('Incomplete worker release')
    staged.replace(bundle)

import gzip
package = json.loads(gzip.decompress(bundle.read_bytes()))
Path('/run/tincan.json').write_text(json.dumps(release['config']))
installer = root / 'install.py'
if not installer.is_file() or installer.read_text() != package['installer']:
    installer.write_text(package['installer'])
os.execv('/usr/bin/python3', ['/usr/bin/python3', '-B', str(installer)])
PYTHON
cat >/etc/systemd/system/tincan-favorites.service <<'UNIT'
[Unit]
Description=Prepare public TinCan favorites and power off
Wants=network-online.target
Requires=tincan-imds.service
After=network-online.target tincan-imds.service
[Service]
Type=oneshot
Environment=AWS_DEFAULT_REGION=us-east-1 AWS_REGION=us-east-1
ExecStart=/usr/bin/python3 -B /opt/tincan/launch.py
ExecStopPost=/usr/bin/systemctl --no-block poweroff
TimeoutStartSec=40min
TimeoutStopSec=30s
KillMode=control-group
UMask=0077
LimitCORE=0
StandardOutput=journal
StandardError=null
[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 /etc/systemd/system/tincan-favorites.service
systemctl daemon-reload
systemctl enable tincan-favorites.service
