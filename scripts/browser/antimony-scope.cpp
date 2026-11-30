// Check Antimony's scoped output before it is reloaded. Only admitted MEMFS files may be referenced.
#include <sbml/SBMLTypes.h>
#include <sbml/packages/comp/common/CompExtensionTypes.h>
#include <fstream>
#include <memory>
#include <string>
LIBSBML_CPP_NAMESPACE_USE
extern "C" int s4h_check_scope(const char* xml, const char* id) {
    try {
        std::unique_ptr<SBMLDocument> document(readSBMLFromString(xml));
        if (!document || !document->getModel() || document->getModel()->getId() != id) return 0;
        auto* comp = dynamic_cast<CompSBMLDocumentPlugin*>(document->getPlugin("comp"));
        if (!comp) return 1;
        for (unsigned int i = 0; i < comp->getNumExternalModelDefinitions(); ++i) {
            const auto source = comp->getExternalModelDefinition(i)->getSource();
            if (source.rfind("/sources/", 0) != 0 || source.find("..") != std::string::npos
                || source.find('\\') != std::string::npos || !std::ifstream(source).good()) return 0;
        }
        return 1;
    } catch (...) { return 0; }
}
