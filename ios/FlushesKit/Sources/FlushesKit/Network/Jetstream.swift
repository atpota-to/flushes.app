import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// One commit off Jetstream, cut to what the feed uses.
public struct JetstreamCommit: Sendable, Equatable {
    public enum Operation: String, Sendable { case create, update, delete }

    public let did: String
    public let timeUs: Int64
    public let operation: Operation
    public let collection: String
    public let rkey: String
    public let cid: String?
    public let record: JSONValue?

    public var uri: String { "at://\(did)/\(collection)/\(rkey)" }

    /// Parse one message. Anything that is not a commit, or has no collection,
    /// is ignored, as the website's client ignores it.
    public init?(message: JSONValue) {
        guard message["kind"]?.stringValue == "commit",
              let did = message["did"]?.nonEmptyString,
              let commit = message["commit"],
              let collection = commit["collection"]?.nonEmptyString,
              let rawOp = commit["operation"]?.stringValue, let operation = Operation(rawValue: rawOp),
              let rkey = commit["rkey"]?.nonEmptyString
        else { return nil }
        self.did = did
        self.timeUs = Int64(message["time_us"]?.doubleValue ?? 0)
        self.operation = operation
        self.collection = collection
        self.rkey = rkey
        self.cid = commit["cid"]?.nonEmptyString
        self.record = commit["record"]
    }
}

/// The live feed, straight from the network, mirrored from
/// `src/lib/jetstream.ts`. Costs flushes.app nothing: the socket is the app's
/// own. It only carries what happens from now on, so the feed still loads its
/// first page over HTTP and layers this on top.
public final class JetstreamClient: @unchecked Sendable {
    public static let url = URL(string: "wss://jetstream2.us-east.bsky.network/subscribe")!

    public enum Status: Sendable { case connecting, live, offline }

    let collections: [String]
    let session: URLSession
    private let lock = NSLock()
    private var task: URLSessionWebSocketTask?
    private var attempt = 0
    private var stopped = false
    private var reconnect: Task<Void, Never>?

    public init(collections: [String] = [NSID.flush], session: URLSession = .shared) {
        self.collections = collections
        self.session = session
    }

    func subscribeURL() -> URL {
        Query.url(Self.url.absoluteString, collections.map { ("wantedCollections", $0) })
    }

    /// Commits as they arrive, plus connection status changes. Finishing the
    /// stream (or cancelling the task iterating it) closes the socket.
    public func events() -> AsyncStream<Event> {
        AsyncStream { continuation in
            lock.lock()
            stopped = false
            lock.unlock()
            continuation.onTermination = { [weak self] _ in self?.stop() }
            connect(continuation)
        }
    }

    public enum Event: Sendable {
        case status(Status)
        case commit(JetstreamCommit)
    }

    public func stop() {
        lock.lock()
        stopped = true
        reconnect?.cancel()
        reconnect = nil
        let current = task
        task = nil
        lock.unlock()
        current?.cancel(with: .goingAway, reason: nil)
    }

    private func connect(_ continuation: AsyncStream<Event>.Continuation) {
        lock.lock()
        if stopped {
            lock.unlock()
            return
        }
        let socket = session.webSocketTask(with: subscribeURL())
        task = socket
        lock.unlock()

        continuation.yield(.status(.connecting))
        socket.resume()
        receive(socket, continuation, opened: false)
    }

    private func receive(_ socket: URLSessionWebSocketTask, _ continuation: AsyncStream<Event>.Continuation, opened: Bool) {
        socket.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let message):
                var isOpen = opened
                if !opened {
                    isOpen = true
                    self.lock.lock()
                    self.attempt = 0
                    self.lock.unlock()
                    continuation.yield(.status(.live))
                }
                let text: String?
                switch message {
                case .string(let string): text = string
                case .data(let data): text = String(data: data, encoding: .utf8)
                @unknown default: text = nil
                }
                if let text, let json = JSONValue.parse(Data(text.utf8)), let commit = JetstreamCommit(message: json) {
                    continuation.yield(.commit(commit))
                }
                self.receive(socket, continuation, opened: isOpen)
            case .failure:
                continuation.yield(.status(.offline))
                self.scheduleReconnect(continuation)
            }
        }
    }

    private func reconnectFired(_ continuation: AsyncStream<Event>.Continuation) {
        lock.lock()
        reconnect = nil
        lock.unlock()
        connect(continuation)
    }

    /// One reconnect path, with capped exponential backoff and jitter so a
    /// shared outage does not bring every client back in lockstep.
    private func scheduleReconnect(_ continuation: AsyncStream<Event>.Continuation) {
        lock.lock()
        guard !stopped, reconnect == nil else {
            lock.unlock()
            return
        }
        let base = min(30_000.0, 1000.0 * pow(2.0, Double(attempt)))
        let delay = (base * (0.5 + Double.random(in: 0..<1))).rounded()
        attempt += 1
        reconnect = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay) * 1_000_000)
            guard let self, !Task.isCancelled else { return }
            self.reconnectFired(continuation)
        }
        lock.unlock()
    }
}
