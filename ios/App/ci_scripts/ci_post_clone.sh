#!/bin/bash
set -euo pipefail
cd "${CI_PRIMARY_REPOSITORY_PATH:?}"
case "${TINCAN_MODE:?Set TINCAN_MODE to checks or release}" in
  checks)
    [[ -z "${TINCAN_ARTIFACT_TOKEN:-}" ]] || exit 1
    ;;
  release)
    [[ -z "${CI_PULL_REQUEST_NUMBER:-}" && "${CI_START_CONDITION:?}" == manual ]]
    [[ "$CI_BRANCH" == main || "$CI_BRANCH" == ticket/* ]]
    [[ "$(git rev-parse HEAD)" == "${CI_COMMIT:?}" ]]
    python3 ios/App/ci_scripts/receive.py
    ;;
  *) exit 1 ;;
esac
