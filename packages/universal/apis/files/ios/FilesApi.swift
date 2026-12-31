import AVFoundation
import ImageIO
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/**
 * Files the person picks, and photos they take, for `pickFiles` and `takePhoto` (`apis/files/page.ts`). The iPhone's own
 * screens do it, so only the camera needs a permission.
 */
final class FilesApi: NSObject, NativeApi {
    /** The largest file taken, in bytes. An app that reads one has it in memory. */
    private static let largest = 50 * 1024 * 1024

    /** How good a photo stays when it is made smaller, from 0 to 1. */
    private static let quality = 0.85

    private struct Refused: LocalizedError {
        let errorDescription: String?
    }

    /** One file as the person chose it: something that hands over where it is, which may take a while. */
    private typealias Choice = (@escaping (Result<URL, Error>) -> Void) -> Void

    private let screen: AppScreen

    /** Reads files, which the screen must not wait for. */
    private let reader = DispatchQueue(label: "dev.auwla.files")

    /** Waits for what the person does with the screen that is open. */
    private var open: (answer: Answer, maxSize: Int)?

    init(screen: AppScreen) {
        self.screen = screen
    }

    func call(_ method: String, _ value: Any?, _ answer: Answer) {
        let values = values(value)
        let maxSize = values["maxSize"] as? Int ?? 0
        switch method {
        case "pick":
            pick(Self.types(in: values["accept"] as? String ?? ""), several: values["multiple"] as? Bool ?? false, maxSize, answer)
        case "photo":
            photo(maxSize, answer)
        case "read":
            reader.async {
                do {
                    let bytes = try PickedFiles.bytes(of: values["file"] as? Int ?? 0, from: values["from"] as? Int ?? 0, to: values["to"] as? Int ?? 0)
                    answer.give(bytes.base64EncodedString())
                } catch {
                    answer.refuse("NotReadableError", error.localizedDescription)
                }
            }
        default:
            answer.refuseUnknown("files.\(method)")
        }
    }

    // ---- Picking ---------------------------------------------------------------------------

    private func show(_ picker: UIViewController, _ maxSize: Int, _ answer: Answer) {
        // One that was left open can no longer be answered.
        give([])
        open = (answer, maxSize)
        // A picker that is swiped away tells its delegate nothing.
        picker.presentationController?.delegate = self
        screen.present(picker)
    }

    /** The iPhone's photos for pictures and films alone, or its files. */
    private func pick(_ types: [UTType], several: Bool, _ maxSize: Int, _ answer: Answer) {
        let isPicture = { (type: UTType) in type.conforms(to: .image) }
        let isFilm = { (type: UTType) in type.conforms(to: .movie) || type.conforms(to: .video) }
        if !types.isEmpty, types.allSatisfy({ isPicture($0) || isFilm($0) }) {
            var settings = PHPickerConfiguration()
            // Zero is as many as they like.
            settings.selectionLimit = several ? 0 : 1
            // A photo as JPEG, which every browser shows, and not in the iPhone's own format.
            settings.preferredAssetRepresentationMode = .compatible
            settings.filter = types.allSatisfy(isPicture) ? .images : types.allSatisfy(isFilm) ? .videos : .any(of: [.images, .videos])
            let picker = PHPickerViewController(configuration: settings)
            picker.delegate = self
            show(picker, maxSize, answer)
        } else {
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: types.isEmpty ? [.item] : types, asCopy: true)
            picker.allowsMultipleSelection = several
            picker.delegate = self
            show(picker, maxSize, answer)
        }
    }

    // Not as a comment of the other sort: the star in `image/*` would open one more inside it.
    // The web's `accept`, such as `image/*,.pdf`, as the iPhone's types. Empty for any file.
    private static func types(in accept: String) -> [UTType] {
        var types: [UTType] = []
        for part in accept.split(separator: ",") {
            let wanted = part.trimmingCharacters(in: .whitespaces).lowercased()
            let type: UTType?
            switch wanted {
            case "": continue
            case "image/*": type = .image
            case "video/*": type = .movie
            case "audio/*": type = .audio
            case "text/*": type = .text
            default: type = wanted.hasPrefix(".") ? UTType(filenameExtension: String(wanted.dropFirst())) : UTType(mimeType: wanted)
            }
            guard let type else {
                // One the iPhone does not know, so it could not show the right files.
                return []
            }
            types.append(type)
        }
        return types
    }

    // ---- Taking a photo --------------------------------------------------------------------

    private func photo(_ maxSize: Int, _ answer: Answer) {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            answer.refuse("NotSupportedError", "this device has no camera.")
            return
        }
        AVCaptureDevice.requestAccess(for: .video) { isAllowed in
            DispatchQueue.main.async { [self] in
                screen.answered()
                guard isAllowed else {
                    answer.refuse("NotAllowedError", "the person did not allow the app to use the camera.")
                    return
                }
                let camera = UIImagePickerController()
                camera.sourceType = .camera
                camera.delegate = self
                show(camera, maxSize, answer)
            }
        }
    }

    // ---- Keeping them ----------------------------------------------------------------------

    /** Keep what was chosen, and answer with what each is, in the order it was chosen in. */
    private func give(_ choices: [Choice]) {
        guard let (answer, maxSize) = open else {
            return
        }
        open = nil
        let all = DispatchGroup()
        var kept = [Result<[String: Any], Error>?](repeating: nil, count: choices.count)
        for (index, choice) in choices.enumerated() {
            all.enter()
            choice { [reader] found in
                // Copied before this returns: the iPhone takes its own copy away then.
                let result = reader.sync { Result { try Self.keep(found.get(), maxSize) } }
                DispatchQueue.main.async {
                    kept[index] = result
                    all.leave()
                }
            }
        }
        all.notify(queue: .main) {
            do {
                answer.give(try kept.compactMap { try $0?.get() })
            } catch {
                NSLog("Auwla: a picked file could not be read: %@", error.localizedDescription)
                answer.refuse("NotReadableError", error.localizedDescription)
            }
        }
    }

    /** Copy one file to where the app keeps it, and say what it is (`HostFile` in `apis/files/page.ts`). */
    private static func keep(_ file: URL, _ maxSize: Int) throws -> [String: Any] {
        var name = file.lastPathComponent
        var type = UTType(filenameExtension: file.pathExtension)
        let number = PickedFiles.add()
        let place = PickedFiles.url(number)

        // A moving picture would stop, so it stays as it is.
        if maxSize > 0, let picture = type, picture.conforms(to: .image), !picture.conforms(to: .gif) {
            let made: UTType = picture.conforms(to: .png) || picture.conforms(to: .webP) ? .png : .jpeg
            try smaller(file, maxSize, made, to: place)
            type = made
            name = "\(file.deletingPathExtension().lastPathComponent).\(made == .png ? "png" : "jpg")"
        } else {
            try FileManager.default.copyItem(at: file, to: place)
        }
        let size = try place.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size <= largest else {
            try? FileManager.default.removeItem(at: place)
            throw Refused(errorDescription: "the file is larger than \(largest / 1024 / 1024) MB.")
        }
        return [
            "file": number,
            "name": name,
            "type": type?.preferredMIMEType ?? "",
            "size": size,
            "address": place.absoluteString,
        ]
    }

    /**
     * Write a picture whose longer side is `maxSize` pixels at most, and the right way up: a camera saves a photo as it held
     * it, with a note of how to turn it.
     */
    private static func smaller(_ file: URL, _ maxSize: Int, _ type: UTType, to place: URL) throws {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxSize,
        ]
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
              let picture = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let made = CGImageDestinationCreateWithURL(place as CFURL, type.identifier as CFString, 1, nil)
        else {
            throw Refused(errorDescription: "it is no picture this device can read.")
        }
        CGImageDestinationAddImage(made, picture, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(made) else {
            throw Refused(errorDescription: "the picture could not be written.")
        }
    }
}

// ---- What the iPhone's screens tell --------------------------------------------------------

extension FilesApi: UIAdaptivePresentationControllerDelegate, UIDocumentPickerDelegate, PHPickerViewControllerDelegate,
    UIImagePickerControllerDelegate, UINavigationControllerDelegate
{
    func presentationControllerDidDismiss(_ controller: UIPresentationController) {
        give([])
    }

    func documentPicker(_ picker: UIDocumentPickerViewController, didPickDocumentsAt files: [URL]) {
        give(files.map { file in
            return { then in then(.success(file)) }
        })
    }

    func documentPickerWasCancelled(_ picker: UIDocumentPickerViewController) {
        give([])
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        give(results.map { result in
            return { then in
                let provider = result.itemProvider
                // Of what it is offered as, the picture or the film itself.
                let type = provider.registeredTypeIdentifiers.first { UTType($0).map { $0.conforms(to: .image) || $0.conforms(to: .movie) } ?? false }
                provider.loadFileRepresentation(forTypeIdentifier: type ?? UTType.item.identifier) { file, error in
                    if let file {
                        then(.success(file))
                    } else {
                        then(.failure(error ?? CocoaError(.fileReadUnknown)))
                    }
                }
            }
        })
    }

    func imagePickerController(_ camera: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        camera.dismiss(animated: true)
        let photo = info[.originalImage] as? UIImage
        give([{ [reader] then in
            reader.async {
                let file = FileManager.default.temporaryDirectory.appendingPathComponent("photo-\(Int(Date().timeIntervalSince1970 * 1000)).jpg")
                do {
                    guard let bytes = photo?.jpegData(compressionQuality: 0.95) else {
                        throw CocoaError(.fileReadCorruptFile)
                    }
                    try bytes.write(to: file)
                    // Away from the reader, which keeps the copy.
                    DispatchQueue.global().async {
                        then(.success(file))
                        try? FileManager.default.removeItem(at: file)
                    }
                } catch {
                    DispatchQueue.global().async { then(.failure(error)) }
                }
            }
        }])
    }

    func imagePickerControllerDidCancel(_ camera: UIImagePickerController) {
        camera.dismiss(animated: true)
        give([])
    }
}
