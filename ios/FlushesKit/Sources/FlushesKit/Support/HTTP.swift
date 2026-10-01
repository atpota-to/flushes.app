import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The one way this package talks to HTTP, so tests can stand in for the
/// network and the app can share one `URLSession`.
public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

public struct URLSessionTransport: HTTPTransport {
    let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw HTTPError(status: 0, message: "Not an HTTP response") }
        return (data, http)
    }
}

/// A non-2xx answer. The message is the body's `message`, else its `error`,
/// when either is short enough to show, as `src/lib/fetch-json.ts` does.
public struct HTTPError: Error, LocalizedError, Sendable, Equatable {
    public let status: Int
    public let message: String

    public init(status: Int, message: String) {
        self.status = status
        self.message = message
    }

    public var errorDescription: String? { message }

    static func from(status: Int, data: Data) -> HTTPError {
        var message = "Request failed with status \(status)"
        if let body = JSONValue.parse(data) {
            let supplied = body["message"]?.nonEmptyString ?? body["error"]?.nonEmptyString
            if let supplied, supplied.count <= 200 { message = supplied }
        }
        return HTTPError(status: status, message: message)
    }
}

/// Plain JSON GETs and POSTs with a deadline.
public struct HTTPClient: Sendable {
    public let transport: HTTPTransport
    public let userAgent: String

    public init(transport: HTTPTransport = URLSessionTransport(), userAgent: String = "Flushes for iOS (https://flushes.app)") {
        self.transport = transport
        self.userAgent = userAgent
    }

    public func getJSON(_ url: URL, timeout: TimeInterval = 15, noStore: Bool = false) async throws -> JSONValue {
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = "GET"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        if noStore { request.cachePolicy = .reloadIgnoringLocalCacheData }
        return try await decode(request)
    }

    public func postJSON(_ url: URL, body: JSONValue, timeout: TimeInterval = 15) async throws -> JSONValue {
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        request.httpBody = try body.encoded()
        return try await decode(request)
    }

    func decode(_ request: URLRequest) async throws -> JSONValue {
        let (data, response) = try await transport.send(request)
        guard (200..<300).contains(response.statusCode) else { throw HTTPError.from(status: response.statusCode, data: data) }
        guard let json = JSONValue.parse(data) else { throw HTTPError(status: response.statusCode, message: "The response was not JSON") }
        return json
    }
}

/// Query strings the way `URLSearchParams` builds them.
public enum Query {
    /// `application/x-www-form-urlencoded`: everything but `A-Za-z0-9*-._`
    /// percent-encoded, and spaces as `+`.
    public static func formEncode(_ pairs: [(String, String)]) -> String {
        pairs.map { "\(component($0.0))=\(component($0.1))" }.joined(separator: "&")
    }

    static func component(_ value: String) -> String {
        var out = ""
        for byte in value.utf8 {
            switch byte {
            case UInt8(ascii: "a")...UInt8(ascii: "z"), UInt8(ascii: "A")...UInt8(ascii: "Z"), UInt8(ascii: "0")...UInt8(ascii: "9"),
                 UInt8(ascii: "*"), UInt8(ascii: "-"), UInt8(ascii: "."), UInt8(ascii: "_"):
                out.append(Character(Unicode.Scalar(byte)))
            case UInt8(ascii: " "):
                out.append("+")
            default:
                out.append(String(format: "%%%02X", byte))
            }
        }
        return out
    }

    public static func url(_ base: String, _ pairs: [(String, String)]) -> URL {
        let query = formEncode(pairs)
        return URL(string: query.isEmpty ? base : "\(base)?\(query)")!
    }

    /// Parse `a=b&c=d` (from a query or a fragment), decoding `+` as a space.
    public static func parse(_ string: String?) -> [String: String] {
        guard let string, !string.isEmpty else { return [:] }
        var result: [String: String] = [:]
        for pair in string.split(separator: "&") {
            let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            let key = decode(String(parts[0]))
            let value = parts.count > 1 ? decode(String(parts[1])) : ""
            if result[key] == nil { result[key] = value }
        }
        return result
    }

    static func decode(_ string: String) -> String {
        string.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? string
    }
}
