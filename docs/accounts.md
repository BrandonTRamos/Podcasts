# Listener accounts

## Create a listener's account

Sign-up is disabled. For internal listeners, follow the [rollout and onboarding checks](iphone/onboarding.md) first. Only use temporary access once the listener can install a build with first-login setup. Never change an established listener’s password during onboarding.

In a private Bash shell with tracing off, select **one** outputs file. For a fresh sandbox, use a controlled test inbox and the outputs just written by that sandbox. For production, skip the sandbox command and follow [production selection](#create-a-listeners-account-in-production).

```sh
OUTPUTS="$PWD/amplify_outputs.json"
```

### Verify the target and create the account

Use this entire procedure for either environment, in the same shell. Stop on any failed command or mismatch. Confirm the AWS identity, region, pool and app client independently against the intended deployment and the build the listener will install.

```sh
set +x
aws sts get-caller-identity
read -r REGION POOL CLIENT < <(node -e '
  const { aws_region, user_pool_id, user_pool_client_id } = require(process.argv[1]).auth
  const target = [aws_region, user_pool_id, user_pool_client_id]
  if (!target.every(value => typeof value === "string" && /^\S+$/.test(value))) process.exit(1)
  console.log(...target)
' "$OUTPUTS")
aws cognito-idp describe-user-pool --region "$REGION" --user-pool-id "$POOL" \
  --query 'UserPool.[Arn,Name,Policies.PasswordPolicy]'
aws cognito-idp describe-user-pool-client --region "$REGION" --user-pool-id "$POOL" \
  --client-id "$CLIENT" --query 'UserPoolClient.[UserPoolId,ClientId,ClientName]'
```

Verify the listener’s identity and control of the email through a trusted channel. Check for an existing account.

```sh
read -r -p 'Verified email: ' EMAIL
aws cognito-idp admin-get-user --region "$REGION" --user-pool-id "$POOL" --username "$EMAIL"
```

Proceed only on `UserNotFoundException` for that verified address. Stop on any other error or match. For an existing pending invitation, follow [reissuing temporary access](iphone/onboarding.md#reissuing-temporary-access). Never transfer an alias. Generate a unique temporary password in a password manager. Meet the verified pool policy with at least eight characters, uppercase and lowercase letters, a number and a symbol, with no whitespace. The [AWS CLI file input](https://docs.aws.amazon.com/cli/latest/userguide/cli-usage-parameters-file.html) reads the password from the pipe. The subshell discards it on exit.

```sh
(
  unset TEMPORARY
  IFS= read -r -s -p 'Temporary password: ' TEMPORARY || exit 1
  echo
  test -n "$TEMPORARY" || exit 1
  printf '%s' "$TEMPORARY" | aws cognito-idp admin-create-user --region "$REGION" \
    --user-pool-id "$POOL" --username "$EMAIL" --temporary-password file:///dev/stdin \
    --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true \
    --message-action SUPPRESS
) && aws cognito-idp admin-get-user --region "$REGION" --user-pool-id "$POOL" --username "$EMAIL"
```

Verify the enabled account, subject, email, verified flag and `FORCE_CHANGE_PASSWORD` status against the creation result. Deliver temporary access and its validity window privately to the verified listener. Only the listener chooses their personal password at sign-in and checks the empty library. Keep credentials, identifiers and raw output out of logs and tickets.

## Create a listener's account in production

Keep existing logins unchanged during upgrades. Before creating a new account, complete the [rollout and onboarding checks](iphone/onboarding.md), including availability of a verified build with first-login setup. In a private Bash shell with tracing off, verify the AWS identity and production app and branch. Fetch fresh outputs into a separate directory. Stop on any error.

```sh
unset OUTPUTS
aws sts get-caller-identity
APP_ID=d1s9jkcv1hp6j9
PROD_DIR=$(mktemp -d) &&
  npx ampx generate outputs --app-id "$APP_ID" --branch main --out-dir "$PROD_DIR" &&
  OUTPUTS="$PROD_DIR/amplify_outputs.json"
```

Continue at [Verify the target and create the account](#verify-the-target-and-create-the-account) in this shell. Use all three blocks, including the private password pipe. Keep `OUTPUTS` pointed at production throughout.
