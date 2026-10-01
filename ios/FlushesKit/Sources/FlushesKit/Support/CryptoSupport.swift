import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

public enum Base64URL {
    public static func encode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    public static func encode(_ string: String) -> String { encode(Data(string.utf8)) }

    public static func decode(_ string: String) -> Data? {
        var base64 = string.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base64.count % 4 != 0 { base64 += "=" }
        return Data(base64Encoded: base64)
    }
}

public enum Random {
    /// Cryptographically secure on every platform Swift runs on.
    public static func bytes(_ count: Int) -> Data {
        var generator = SystemRandomNumberGenerator()
        return Data((0..<count).map { _ in UInt8.random(in: .min ... .max, using: &generator) })
    }

    public static func token(_ byteCount: Int = 32) -> String {
        Base64URL.encode(bytes(byteCount))
    }
}

public enum Digest {
    public static func sha256(_ data: Data) -> Data { Data(SHA256.hash(data: data)) }
    public static func sha256Base64URL(_ string: String) -> String { Base64URL.encode(sha256(Data(string.utf8))) }
}

/// PKCE (RFC 7636), S256.
public struct PKCE: Sendable, Equatable {
    public let verifier: String
    public let challenge: String
    public let method = "S256"

    public init(verifier: String = Random.token(32)) {
        self.verifier = verifier
        self.challenge = Digest.sha256Base64URL(verifier)
    }
}

/// A DPoP key (RFC 9449): an ES256 key pair that every token in a session is
/// bound to. The private half never leaves the device.
public struct DPoPKey: Sendable {
    /// The private scalar. Kept as bytes rather than as a key object so the
    /// type is plainly Sendable; the key is rebuilt to sign.
    public let rawRepresentation: Data

    public init() {
        rawRepresentation = P256.Signing.PrivateKey().rawRepresentation
    }

    public init(rawRepresentation: Data) throws {
        self.rawRepresentation = try P256.Signing.PrivateKey(rawRepresentation: rawRepresentation).rawRepresentation
    }

    var privateKey: P256.Signing.PrivateKey {
        // Validated in the initialiser, so this cannot fail.
        try! P256.Signing.PrivateKey(rawRepresentation: rawRepresentation)
    }

    /// The public key as a JWK.
    public var publicJWK: JSONValue {
        let raw = privateKey.publicKey.rawRepresentation
        return [
            "kty": "EC",
            "crv": "P-256",
            "x": .string(Base64URL.encode(raw.prefix(32))),
            "y": .string(Base64URL.encode(raw.suffix(32))),
        ]
    }

    /// A signed DPoP proof for one request.
    ///
    /// `htu` is the URL without its query or fragment. `nonce` is the server's
    /// latest `DPoP-Nonce` for that origin, and `accessToken`, when present,
    /// binds the proof to it through `ath`. Absent values are left out of the
    /// payload rather than written as null, as the reference client does.
    public func proof(method: String, url: URL, nonce: String?, accessToken: String?, now: Date = Date()) throws -> String {
        var payload: [String: JSONValue] = [
            "jti": .string(Random.token(16)),
            "htm": .string(method),
            "htu": .string(Self.htu(url)),
            "iat": .number((now.timeIntervalSince1970).rounded(.down)),
        ]
        if let nonce { payload["nonce"] = .string(nonce) }
        if let accessToken { payload["ath"] = .string(Digest.sha256Base64URL(accessToken)) }
        let header: JSONValue = ["typ": "dpop+jwt", "alg": "ES256", "jwk": publicJWK]
        return try JWT.sign(header: header, payload: .object(payload), key: privateKey)
    }

    static func htu(_ url: URL) -> String {
        let string = url.absoluteString
        let end = string.firstIndex(where: { $0 == "?" || $0 == "#" }) ?? string.endIndex
        return String(string[..<end])
    }
}

enum JWT {
    static func sign(header: JSONValue, payload: JSONValue, key: P256.Signing.PrivateKey) throws -> String {
        let input = Base64URL.encode(try header.encoded()) + "." + Base64URL.encode(try payload.encoded())
        let signature = try key.signature(for: Data(input.utf8))
        return input + "." + Base64URL.encode(signature.rawRepresentation)
    }

    /// Verify an ES256 JWT against a JWK, for tests.
    static func verify(_ token: String, jwk: JSONValue) -> Bool {
        let parts = token.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3,
              let x = jwk["x"]?.stringValue.flatMap(Base64URL.decode),
              let y = jwk["y"]?.stringValue.flatMap(Base64URL.decode),
              let signatureData = Base64URL.decode(String(parts[2])),
              let publicKey = try? P256.Signing.PublicKey(rawRepresentation: x + y),
              let signature = try? P256.Signing.ECDSASignature(rawRepresentation: signatureData)
        else { return false }
        return publicKey.isValidSignature(signature, for: Data("\(parts[0]).\(parts[1])".utf8))
    }

    static func decodePart(_ token: String, index: Int) -> JSONValue? {
        let parts = token.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, let data = Base64URL.decode(String(parts[index])) else { return nil }
        return JSONValue.parse(data)
    }
}
