import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Playback can outlive the page. Amplify remains the only writer of the sign-in item.
/// AppSync authenticates every grant. Local claims only select the account and when to renew.
@MainActor
final class PreparedSession {
    private struct Claims: Decodable {
        let sub, token_use, client_id, iss: String
        let exp: TimeInterval
        let origin_jti: String?

        func sameAccount(as other: Claims) -> Bool {
            sub == other.sub && client_id == other.client_id && iss == other.iss
        }

        static func access(_ token: String) -> Self? {
            let pieces = token.split(separator: ".")
            guard pieces.count == 3 else { return nil }
            var base64 = pieces[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
            base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
            guard let data = Data(base64Encoded: base64),
                  let claims = try? JSONDecoder().decode(Self.self, from: data),
                  claims.token_use == "access" else { return nil }
            return claims
        }
    }

    private struct Item: Decodable {
        let version: Int
        let owner: String
        let clearing: String?
        let tokens: [String: String]
    }

    private let endpoint: URL
    private let original: String
    private let claims: Claims
    private let cognito: URL
    private let read: @MainActor () async throws -> String?
    private let now: @MainActor () -> TimeInterval
    private let send: PreparedRequest
    private var renewal: Task<String, Error>?
    private var invalidated = false
    private var current: String
    private var expiry: TimeInterval

    init?(endpoint: URL, owner: String, token: String, read: @escaping @MainActor () async throws -> String?,
          now: @escaping @MainActor () -> TimeInterval, send: @escaping PreparedRequest) {
        guard let claims = Claims.access(token), claims.sub == owner, !claims.client_id.isEmpty,
              let host = endpoint.host, endpoint.absoluteString == "https://\(host)/graphql",
              host.range(of: #"^[a-z0-9]+\.appsync-api\.[a-z0-9-]+\.amazonaws\.com$"#, options: .regularExpression) != nil
        else { return nil }
        let region = host.split(separator: ".")[2]
        let service = "https://cognito-idp.\(region).amazonaws.com/"
        guard claims.iss.hasPrefix(service + region + "_"), let cognito = URL(string: service) else { return nil }
        self.endpoint = endpoint
        self.original = token
        self.claims = claims
        self.cognito = cognito
        self.current = token
        self.expiry = claims.exp
        self.read = read
        self.now = now
        self.send = send
    }

    private func savedSession() async throws -> (access: String, expiry: TimeInterval, refresh: String) {
        let prefix = "CognitoIdentityServiceProvider." + claims.client_id + "."
        guard let text = try await read(),
              let item = try? JSONDecoder().decode(Item.self, from: Data(text.utf8)),
              item.version == 1, item.owner == claims.sub, item.clearing == nil,
              let name = item.tokens[prefix + "LastAuthUser"], !name.isEmpty,
              let access = item.tokens[prefix + name + ".accessToken"],
              let saved = Claims.access(access), saved.sameAccount(as: claims),
              access == original || (claims.origin_jti?.isEmpty == false && saved.origin_jti == claims.origin_jti),
              let token = item.tokens[prefix + name + ".refreshToken"], !token.isEmpty
        else { throw URLError(.userAuthenticationRequired) }
        return (access, saved.exp, token)
    }

    func sameLogin(as other: PreparedSession) -> Bool {
        endpoint == other.endpoint && claims.sameAccount(as: other.claims)
            && (original == other.original || (claims.origin_jti?.isEmpty == false && claims.origin_jti == other.claims.origin_jti))
    }

    func invalidate() {
        invalidated = true
        renewal?.cancel()
    }

    func accessToken() async throws -> String {
        guard !invalidated else { throw URLError(.userAuthenticationRequired) }
        // Only the page-supplied credential can be used without consulting the saved login.
        if current == original, expiry > now() + 30 { return current }
        let saved = try await savedSession()
        guard !invalidated else { throw URLError(.userAuthenticationRequired) }
        try Task.checkCancellation()
        if expiry > now() + 30 { return current }
        if saved.expiry > now() + 30 { return saved.access }
        if let renewal { return try await renewal.value }
        let task = Task {
            defer { renewal = nil }
            return try await renew(saved.refresh)
        }
        renewal = task
        return try await task.value
    }

    private func renew(_ refresh: String) async throws -> String {
        try Task.checkCancellation()
        // REFRESH_TOKEN_AUTH is disabled for app clients that rotate refresh tokens.
        var request = URLRequest(url: cognito, timeoutInterval: 2)
        request.httpMethod = "POST"
        request.setValue("application/x-amz-json-1.1", forHTTPHeaderField: "Content-Type")
        request.setValue("AWSCognitoIdentityProviderService.InitiateAuth", forHTTPHeaderField: "X-Amz-Target")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "AuthFlow": "REFRESH_TOKEN_AUTH", "ClientId": claims.client_id, "AuthParameters": ["REFRESH_TOKEN": refresh]
        ])
        let (data, response) = try await send(request)
        let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        if response.statusCode == 400, let denial = result?["__type"] as? String,
           ["NotAuthorizedException", "UserNotFoundException", "PasswordResetRequiredException",
            "UserNotConfirmedException", "TokenRevokedException"].contains(denial) {
            invalidated = true
        }
        guard !invalidated, response.statusCode == 200,
              let fields = result?["AuthenticationResult"] as? [String: Any],
              let access = fields["AccessToken"] as? String, let next = Claims.access(access),
              next.sameAccount(as: claims), next.origin_jti == claims.origin_jti,
              next.exp > now() + 30, try await savedSession().refresh == refresh, !invalidated
        else { throw URLError(.userAuthenticationRequired) }
        current = access
        expiry = next.exp
        return access
    }
}
