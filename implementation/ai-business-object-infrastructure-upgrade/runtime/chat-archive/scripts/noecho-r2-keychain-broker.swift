import Foundation
import Security

let formalService = "com.indivisual.cloudflare.r2.indivisual-internal-assets.20260819"
let syntheticService = "com.indivisual.cloudflare.r2.indivisual-internal-assets.synthetic.20260819"
let accounts = ["access_key_id", "secret_access_key", "account_id", "jurisdiction", "bucket_name", "endpoint"]

struct Entry: Decodable { let account: String; let value: String }
struct Request: Decodable { let entries: [Entry]? }
enum Lookup { case present, absent, failure }
enum BrokerError: Error { case rejected, injectedFailure, keychainFailure }

protocol KeychainBackend: AnyObject {
  func lookup(service: String, account: String) -> Lookup
  func add(service: String, entry: Entry) -> Bool
  func delete(service: String, account: String) -> Bool
}

final class SecurityBackend: KeychainBackend {
  private func findItem(service: String, account: String) -> (OSStatus, SecKeychainItem?) {
    var item: SecKeychainItem?
    let status = service.withCString { servicePointer in
      account.withCString { accountPointer in
        SecKeychainFindGenericPassword(nil, UInt32(service.utf8.count), servicePointer, UInt32(account.utf8.count), accountPointer, nil, nil, &item)
      }
    }
    return (status, item)
  }

  func lookup(service: String, account: String) -> Lookup {
    switch findItem(service: service, account: account).0 {
    case errSecSuccess: return .present
    case errSecItemNotFound: return .absent
    default: return .failure
    }
  }

  func add(service: String, entry: Entry) -> Bool {
    let value = Data(entry.value.utf8)
    let status = service.withCString { servicePointer in
      entry.account.withCString { accountPointer in
        value.withUnsafeBytes { bytes in
          SecKeychainAddGenericPassword(nil, UInt32(service.utf8.count), servicePointer, UInt32(entry.account.utf8.count), accountPointer, UInt32(bytes.count), bytes.baseAddress!, nil)
        }
      }
    }
    return status == errSecSuccess
  }

  func delete(service: String, account: String) -> Bool {
    let (status, item) = findItem(service: service, account: account)
    return status == errSecSuccess && item.map { SecKeychainItemDelete($0) == errSecSuccess } == true
  }
}

final class FakeBackend: KeychainBackend {
  private var records = Set<String>()
  private(set) var deleted = [String]()
  private let externalKey = "external.service\u{1f}external-account"
  init() { records.insert(externalKey) }
  private func key(service: String, account: String) -> String { "\(service)\u{1f}\(account)" }
  func lookup(service: String, account: String) -> Lookup { records.contains(key(service: service, account: account)) ? .present : .absent }
  func add(service: String, entry: Entry) -> Bool { records.insert(key(service: service, account: entry.account)); return true }
  func delete(service: String, account: String) -> Bool {
    let candidate = key(service: service, account: account)
    guard records.remove(candidate) != nil else { return false }
    deleted.append(candidate)
    return true
  }
  func exactAbsent() -> Bool { accounts.allSatisfy { !records.contains(key(service: syntheticService, account: $0)) } }
  func externalUntouched() -> Bool { records.contains(externalKey) && !deleted.contains(externalKey) }
  func insertPreexisting() { records.insert(key(service: syntheticService, account: accounts[0])) }
  func preexistingPresent() -> Bool { records.contains(key(service: syntheticService, account: accounts[0])) }
}

func exitFailure() -> Never {
  FileHandle.standardError.write(Data("{\"ok\":false,\"code\":\"broker_rejected\"}\n".utf8))
  Foundation.exit(1)
}

func writeSuccess(_ stages: [String: Bool]) {
  guard let data = try? JSONSerialization.data(withJSONObject: ["ok": true, "stages": stages], options: []) else { exitFailure() }
  FileHandle.standardOutput.write(data)
}

func readValue(service: String, account: String) throws -> String {
  var passwordLength: UInt32 = 0
  var passwordData: UnsafeMutableRawPointer?
  var item: SecKeychainItem?
  let status = service.withCString { servicePointer in
    account.withCString { accountPointer in
      SecKeychainFindGenericPassword(nil, UInt32(service.utf8.count), servicePointer, UInt32(account.utf8.count), accountPointer, &passwordLength, &passwordData, &item)
    }
  }
  guard status == errSecSuccess, let passwordData else { throw BrokerError.keychainFailure }
  defer { SecKeychainItemFreeContent(nil, passwordData) }
  let data = Data(bytes: passwordData, count: Int(passwordLength))
  guard let value = String(data: data, encoding: .utf8), !value.isEmpty else { throw BrokerError.keychainFailure }
  return value
}

func writeBundle(service: String) throws {
  var bundle = [String: String]()
  for account in accounts { bundle[account] = try readValue(service: service, account: account) }
  guard let data = try? JSONSerialization.data(withJSONObject: bundle, options: []) else { throw BrokerError.rejected }
  FileHandle.standardOutput.write(data)
}

func exactEntries(_ entries: [Entry]?) throws -> [Entry] {
  guard let entries, entries.count == accounts.count else { throw BrokerError.rejected }
  for (index, entry) in entries.enumerated() {
    if entry.account != accounts[index] || entry.value.isEmpty { throw BrokerError.rejected }
  }
  return entries
}

func requireAbsent(_ backend: KeychainBackend, service: String) throws {
  for account in accounts {
    switch backend.lookup(service: service, account: account) {
    case .absent: continue
    case .present: throw BrokerError.rejected
    case .failure: throw BrokerError.keychainFailure
    }
  }
}

func requirePresent(_ backend: KeychainBackend, service: String) throws {
  for account in accounts {
    if backend.lookup(service: service, account: account) != .present { throw BrokerError.keychainFailure }
  }
}

func deleteOwned(_ backend: KeychainBackend, service: String, owned: [String]) throws {
  for account in owned.reversed() {
    guard backend.delete(service: service, account: account) else { throw BrokerError.keychainFailure }
  }
}

func create(_ backend: KeychainBackend, service: String, entries: [Entry], failAfter: Int? = nil) throws -> [String] {
  try requireAbsent(backend, service: service)
  var owned = [String]()
  do {
    for (index, entry) in entries.enumerated() {
      guard backend.add(service: service, entry: entry) else { throw BrokerError.keychainFailure }
      owned.append(entry.account)
      if failAfter == index + 1 { throw BrokerError.injectedFailure }
    }
    try requirePresent(backend, service: service)
    return owned
  } catch {
    try deleteOwned(backend, service: service, owned: owned)
    try requireAbsent(backend, service: service)
    throw error
  }
}

func syntheticEntries() -> [Entry] { accounts.map { Entry(account: $0, value: UUID().uuidString) } }

func runSyntheticExercise() throws -> [String: Bool] {
  let backend = SecurityBackend()
  let owned = try create(backend, service: syntheticService, entries: syntheticEntries())
  try deleteOwned(backend, service: syntheticService, owned: owned)
  try requireAbsent(backend, service: syntheticService)
  return ["create": true, "presence": true, "delete": true, "terminal_absent": true]
}

func runFailureMatrix() throws -> [String: Bool] {
  let entries = syntheticEntries()
  for position in 1...accounts.count {
    let backend = FakeBackend()
    do {
      _ = try create(backend, service: syntheticService, entries: entries, failAfter: position)
      throw BrokerError.rejected
    } catch BrokerError.injectedFailure {}
    guard backend.exactAbsent(), backend.externalUntouched(), backend.deleted.count == position else { throw BrokerError.rejected }
  }
  let oldItemBackend = FakeBackend()
  oldItemBackend.insertPreexisting()
  do {
    _ = try create(oldItemBackend, service: syntheticService, entries: entries)
    throw BrokerError.rejected
  } catch BrokerError.rejected {}
  guard oldItemBackend.preexistingPresent(), oldItemBackend.externalUntouched(), oldItemBackend.deleted.isEmpty else { throw BrokerError.rejected }
  return ["failure_positions_1_to_6": true, "same_attempt_only": true, "old_item_untouched": true, "external_item_untouched": true, "terminal_absent": true]
}

let arguments = CommandLine.arguments
guard arguments.count == 3 else { exitFailure() }
let operation = arguments[1]
let service = arguments[2]

do {
  if operation == "selftest" && service == syntheticService {
    writeSuccess(try runFailureMatrix())
  } else if operation == "exercise" && service == syntheticService {
    writeSuccess(try runSyntheticExercise())
  } else if operation == "create" && service == formalService {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let request = try? JSONDecoder().decode(Request.self, from: input) else { exitFailure() }
    let owned = try create(SecurityBackend(), service: service, entries: exactEntries(request.entries))
    writeSuccess(["create": true, "presence": owned.count == accounts.count])
  } else if operation == "read" && service == formalService {
    try writeBundle(service: service)
  } else {
    exitFailure()
  }
} catch {
  exitFailure()
}
