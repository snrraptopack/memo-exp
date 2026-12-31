import ContactsUI

/**
 * The person chooses someone in the iPhone's own list, for `navigator.contacts` (`apis/contacts/page.ts`). The app gets only
 * what they chose, so it needs no permission.
 */
final class ContactsApi: NSObject, NativeApi, CNContactPickerDelegate {
    private let screen: AppScreen

    /** Waits for the choice, and what is chosen by: `tel`, `email` or `name`. */
    private var open: (answer: Answer, by: String)?

    init(screen: AppScreen) {
        self.screen = screen
    }

    /** `value` is what to choose by. */
    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        let by = value as? String ?? "name"
        let list = CNContactPickerViewController()
        list.delegate = self
        if by != "name" {
            let all = by == "tel" ? "phoneNumbers" : "emailAddresses"
            list.displayedPropertyKeys = [by == "tel" ? CNContactPhoneNumbersKey : CNContactEmailAddressesKey]
            list.predicateForEnablingContact = NSPredicate(format: "\(all).@count > 0")
            // Someone with several shows them, to choose one of.
            list.predicateForSelectionOfContact = NSPredicate(format: "\(all).@count == 1")
        }
        open = (answer, by)
        screen.present(list)
    }

    func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
        give(nil)
    }

    func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
        guard let by = open?.by else {
            return
        }
        var chosen = ["name": Self.name(of: contact)]
        if by == "tel" {
            chosen[by] = contact.phoneNumbers.first?.value.stringValue
        } else if by == "email" {
            chosen[by] = contact.emailAddresses.first.map { $0.value as String }
        }
        give(chosen)
    }

    /** One number or address of someone who has several. */
    func contactPicker(_ picker: CNContactPickerViewController, didSelect property: CNContactProperty) {
        guard let by = open?.by else {
            return
        }
        var chosen = ["name": Self.name(of: property.contact)]
        chosen[by] = (property.value as? CNPhoneNumber)?.stringValue ?? property.value as? String
        give(chosen)
    }

    private func give(_ chosen: [String: String]?) {
        open?.answer.give(chosen)
        open = nil
    }

    private static func name(of contact: CNContact) -> String {
        // Asked for a part that was not read, a contact ends the app.
        guard contact.areKeysAvailable([CNContactFormatter.descriptorForRequiredKeys(for: .fullName), CNContactOrganizationNameKey as CNKeyDescriptor]) else {
            return ""
        }
        return CNContactFormatter.string(from: contact, style: .fullName) ?? contact.organizationName
    }
}
