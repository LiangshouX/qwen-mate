package com.qwenmate.handler.context;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.editor.SelectionModel;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.roots.ProjectFileIndex;
import com.intellij.openapi.util.TextRange;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.psi.PsiDocumentManager;
import com.intellij.psi.PsiElement;
import com.intellij.psi.PsiFile;
import com.intellij.psi.PsiNamedElement;
import com.intellij.psi.PsiReference;
import com.intellij.psi.search.GlobalSearchScope;
import com.intellij.psi.search.SearchScope;
import com.intellij.psi.search.searches.ReferencesSearch;
import com.intellij.util.Query;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.util.Collection;
import java.util.HashSet;
import java.util.Set;

/**
 * Java-specific context collection.
 *
 * <p>All Java-plugin-only PSI types are accessed through {@link JavaPsiBridge}
 * cached reflection handles so the compiled class contains no cross-plugin
 * constant-pool references.</p>
 */
public class JavaContextCollector {

    private static final Logger LOG = Logger.getInstance(JavaContextCollector.class);
    private static final int MAX_RELATED_DEFINITIONS = 8;
    private static final int MAX_USAGES_LIMIT = 20;
    private static final String MODIFIER_PUBLIC = "public";
    private static final String MODIFIER_STATIC = "static";

    /**
     * Collect all Java-specific semantic context.
     * Called via reflection from ContextCollector.
     */
    public static void collectJavaContext(
            @NotNull JsonObject semanticData,
            @NotNull Editor editor,
            @NotNull Project project,
            @NotNull PsiFile psiFile,
            @NotNull Document document) {

        if (!JavaPsiBridge.isAvailable()) {
            return;
        }
        int offset = editor.getCaretModel().getOffset();

        // 1. Current Scope
        try {
            JsonObject scopeInfo = getCurrentScope(psiFile, offset);
            if (scopeInfo != null && scopeInfo.size() > 0) {
                semanticData.add("scope", scopeInfo);
            }
        } catch (Throwable t) {
            LOG.debug("Failed to collect scope info: " + t.getMessage());
        }

        // 2. References
        try {
            SelectionModel selectionModel = editor.getSelectionModel();
            JsonArray references = selectionModel.hasSelection()
                    ? getReferences(psiFile, selectionModel.getSelectionStart(), selectionModel.getSelectionEnd())
                    : getReferences(psiFile, offset, offset);
            if (references.size() > 0) {
                semanticData.add("references", references);
            }
        } catch (Throwable t) {
            LOG.debug("Failed to collect references: " + t.getMessage());
        }

        // 3. Class Hierarchy, Fields, Annotations
        try {
            PsiElement cls = getContainingClass(psiFile, offset);
            if (cls != null) {
                JsonObject hierarchy = getClassHierarchy(cls);
                if (hierarchy.size() > 0) {
                    semanticData.add("classHierarchy", hierarchy);
                }
                JsonArray fields = getClassFields(cls);
                if (fields.size() > 0) {
                    semanticData.add("fields", fields);
                }
                JsonArray annotations = getAnnotations(cls);
                if (annotations.size() > 0) {
                    semanticData.add("annotations", annotations);
                }
            }
        } catch (Throwable t) {
            LOG.debug("Failed to collect class info: " + t.getMessage());
        }

        // 4. Method Calls
        try {
            JsonArray methodCalls = getMethodCalls(psiFile, offset);
            if (methodCalls.size() > 0) {
                semanticData.add("methodCalls", methodCalls);
            }
        } catch (Throwable t) {
            LOG.debug("Failed to collect method calls: " + t.getMessage());
        }

        // 5. Imports
        try {
            JsonArray imports = getImports(psiFile);
            if (imports.size() > 0) {
                semanticData.add("imports", imports);
            }
        } catch (Throwable t) {
            LOG.debug("Failed to collect imports: " + t.getMessage());
        }

        // 6. Package Info
        try {
            String pkg = getPackageName(psiFile);
            if (pkg != null) {
                semanticData.addProperty("package", pkg);
            }
        } catch (Throwable t) {
            LOG.debug("Failed to collect package info: " + t.getMessage());
        }
    }

    /**
     * Collect focused context (selected functions, dependencies, usages).
     * Returns true if focused context was collected, false to use fallback.
     */
    public static boolean collectFocusedContext(
            @NotNull JsonObject semanticData,
            @NotNull Editor editor,
            @NotNull Project project,
            @NotNull PsiFile psiFile) {

        if (!JavaPsiBridge.isAvailable()) {
            return false;
        }
        try {
            JsonArray selectedFunctions = collectSelectedFunctions(psiFile, editor);
            if (selectedFunctions.size() > 0) {
                semanticData.add("selectedFunctions", selectedFunctions);
                semanticData.add("externalDependencies",
                        collectExternalDependencies(psiFile, selectedFunctions, project, editor));
                semanticData.add("usages",
                        collectUsages(psiFile, selectedFunctions, project, editor));
                return true;
            } else {
                int offset = editor.getCaretModel().getOffset();
                semanticData.add("relatedDefinitions", getRelatedDefinitions(psiFile, offset, project));
                return false;
            }
        } catch (Throwable t) {
            LOG.debug("Failed to collect focused context: " + t.getMessage());
            return false;
        }
    }

    // ==================== Private Helper Methods ====================

    private static String getNamedName(Object named) {
        if (named instanceof PsiNamedElement) {
            return ((PsiNamedElement) named).getName();
        }
        return null;
    }

    private static JsonObject getCurrentScope(PsiFile psiFile, int offset) {
        JsonObject scope = new JsonObject();
        PsiElement element = psiFile.findElementAt(offset);
        if (element == null) {
            return scope;
        }

        PsiElement parent = element;
        int depth = 0;
        while (parent != null && depth < 50) {
            if (JavaPsiBridge.isInstance(parent, JavaPsiBridge.PSI_METHOD)) {
                String name = getNamedName(parent);
                scope.addProperty("method", name);
                String signature = getMethodSignature(parent);
                if (signature != null) {
                    scope.addProperty("methodSignature", signature);
                }
                break;
            } else if (JavaPsiBridge.isInstance(parent, JavaPsiBridge.PSI_CLASS)) {
                String name = getNamedName(parent);
                if (name != null) {
                    scope.addProperty("class", name);
                }
            }
            parent = parent.getParent();
            depth++;
        }
        return scope.size() > 0 ? scope : null;
    }

    private static String getMethodSignature(Object method) {
        try {
            StringBuilder sig = new StringBuilder();
            sig.append(getNamedName(method)).append("(");
            Object parameterList = JavaPsiBridge.invoke(method, JavaPsiBridge.METHOD_GET_PARAMETER_LIST);
            Object[] params = JavaPsiBridge.invokeArray(
                    parameterList, JavaPsiBridge.PARAMETER_LIST_GET_PARAMETERS);
            for (int i = 0; i < params.length; i++) {
                if (i > 0) {
                    sig.append(", ");
                }
                Object type = JavaPsiBridge.invoke(params[i], JavaPsiBridge.VARIABLE_GET_TYPE);
                sig.append(JavaPsiBridge.invokeString(type, JavaPsiBridge.TYPE_GET_PRESENTABLE_TEXT));
            }
            sig.append(")");
            return sig.toString();
        } catch (Exception e) {
            LOG.warn("Failed to get method signature: " + e.getMessage());
            return null;
        }
    }

    @Nullable
    private static PsiElement getContainingClass(PsiFile psiFile, int offset) {
        PsiElement element = psiFile.findElementAt(offset);
        if (element == null) {
            return null;
        }
        return JavaPsiBridge.parentOfType(element, JavaPsiBridge.PSI_CLASS);
    }

    private static JsonObject getClassHierarchy(PsiElement psiClass) {
        JsonObject hierarchy = new JsonObject();
        Object superClass = JavaPsiBridge.invoke(psiClass, JavaPsiBridge.CLASS_GET_SUPER_CLASS);
        if (superClass != null) {
            String superName = JavaPsiBridge.invokeString(superClass, JavaPsiBridge.CLASS_GET_QUALIFIED_NAME);
            if (superName != null && !"java.lang.Object".equals(superName)) {
                hierarchy.addProperty("extends", superName);
            }
        }

        Object[] interfaces = JavaPsiBridge.invokeArray(psiClass, JavaPsiBridge.CLASS_GET_IMPLEMENTS_LIST_TYPES);
        if (interfaces.length > 0) {
            JsonArray arr = new JsonArray();
            for (Object iface : interfaces) {
                String canonical = JavaPsiBridge.invokeString(iface, JavaPsiBridge.TYPE_GET_CANONICAL_TEXT);
                if (canonical != null) {
                    arr.add(canonical);
                }
            }
            hierarchy.add("implements", arr);
        }
        return hierarchy;
    }

    private static JsonArray getClassFields(PsiElement psiClass) {
        JsonArray fields = new JsonArray();
        for (Object field : JavaPsiBridge.invokeArray(psiClass, JavaPsiBridge.CLASS_GET_FIELDS)) {
            JsonObject info = new JsonObject();
            info.addProperty("name", getNamedName(field));
            Object type = JavaPsiBridge.invoke(field, JavaPsiBridge.VARIABLE_GET_TYPE);
            info.addProperty("type", JavaPsiBridge.invokeString(type, JavaPsiBridge.TYPE_GET_PRESENTABLE_TEXT));

            Object modifierList = JavaPsiBridge.invoke(field, JavaPsiBridge.MODIFIER_OWNER_GET_MODIFIER_LIST);
            if (modifierList instanceof PsiElement) {
                String mods = ((PsiElement) modifierList).getText();
                if (!mods.isEmpty()) {
                    info.addProperty("modifiers", mods);
                }
            }
            fields.add(info);
        }
        return fields;
    }

    private static JsonArray getAnnotations(PsiElement psiClass) {
        JsonArray annotations = new JsonArray();
        for (Object ann : JavaPsiBridge.invokeArray(psiClass, JavaPsiBridge.CLASS_GET_ANNOTATIONS)) {
            String qName = JavaPsiBridge.invokeString(ann, JavaPsiBridge.ANNOTATION_GET_QUALIFIED_NAME);
            if (qName != null) {
                annotations.add(qName);
            }
        }
        return annotations;
    }

    private static JsonArray getMethodCalls(PsiFile psiFile, int offset) {
        JsonArray calls = new JsonArray();
        PsiElement element = psiFile.findElementAt(offset);
        if (element == null) {
            return calls;
        }

        PsiElement containingMethod = JavaPsiBridge.parentOfType(element, JavaPsiBridge.PSI_METHOD);
        PsiElement scope = containingMethod != null ? containingMethod : psiFile;

        Collection<PsiElement> methodCalls = JavaPsiBridge.childrenOfType(
                scope, JavaPsiBridge.PSI_METHOD_CALL_EXPRESSION);
        for (PsiElement call : methodCalls) {
            Object resolved = JavaPsiBridge.invoke(call, JavaPsiBridge.METHOD_CALL_RESOLVE_METHOD);
            if (resolved == null) {
                continue;
            }

            JsonObject info = new JsonObject();
            info.addProperty("name", getNamedName(resolved));

            Object declClass = JavaPsiBridge.invoke(resolved, JavaPsiBridge.MEMBER_GET_CONTAINING_CLASS);
            if (declClass != null) {
                String qName = JavaPsiBridge.invokeString(declClass, JavaPsiBridge.CLASS_GET_QUALIFIED_NAME);
                if (qName != null) {
                    info.addProperty("class", qName);
                }
            }

            calls.add(info);
        }
        return calls;
    }

    private static JsonArray getImports(PsiFile psiFile) {
        JsonArray imports = new JsonArray();
        if (!JavaPsiBridge.isInstance(psiFile, JavaPsiBridge.PSI_JAVA_FILE)) {
            return imports;
        }

        Object importList = JavaPsiBridge.invoke(psiFile, JavaPsiBridge.JAVA_FILE_GET_IMPORT_LIST);
        if (importList != null) {
            for (Object stmt : JavaPsiBridge.invokeArray(
                    importList, JavaPsiBridge.IMPORT_LIST_GET_IMPORT_STATEMENTS)) {
                String qName = JavaPsiBridge.invokeString(
                        stmt, JavaPsiBridge.IMPORT_STATEMENT_GET_QUALIFIED_NAME);
                if (qName != null) {
                    imports.add(qName);
                }
            }
        }
        return imports;
    }

    private static String getPackageName(PsiFile psiFile) {
        if (JavaPsiBridge.isInstance(psiFile, JavaPsiBridge.PSI_JAVA_FILE)) {
            return JavaPsiBridge.invokeString(psiFile, JavaPsiBridge.JAVA_FILE_GET_PACKAGE_NAME);
        }
        return null;
    }

    private static JsonArray getReferences(PsiFile psiFile, int start, int end) {
        JsonArray refs = new JsonArray();
        PsiElement element = psiFile.findElementAt(start);
        if (element == null) {
            return refs;
        }

        Set<String> seen = new HashSet<>();
        collectReferences(element, refs, seen);
        if (element.getParent() != null) {
            collectReferences(element.getParent(), refs, seen);
        }
        return refs;
    }

    private static void collectReferences(PsiElement element, JsonArray refs, Set<String> seen) {
        for (PsiReference ref : element.getReferences()) {
            PsiElement resolved = ref.resolve();
            if (resolved instanceof PsiNamedElement) {
                PsiNamedElement named = (PsiNamedElement) resolved;
                String name = named.getName();
                if (name == null || seen.contains(name)) {
                    continue;
                }

                JsonObject info = new JsonObject();
                info.addProperty("name", name);
                info.addProperty("type", resolved.getClass().getSimpleName());

                PsiFile file = resolved.getContainingFile();
                if (file != null) {
                    VirtualFile vFile = file.getVirtualFile();
                    if (vFile != null) {
                        info.addProperty("file", formatPath(vFile.getPath()));
                    } else {
                        info.addProperty("file", file.getName());
                    }
                }

                seen.add(name);
                refs.add(info);
            } else if (JavaPsiBridge.isInstance(element, JavaPsiBridge.PSI_REFERENCE_EXPRESSION)) {
                // FALLBACK for unresolved references (crucial for Lombok without plugin)
                String unresolvedName = JavaPsiBridge.invokeString(
                        element, JavaPsiBridge.REFERENCE_EXPRESSION_GET_REFERENCE_NAME);
                if (unresolvedName != null && !seen.contains("unresolved:" + unresolvedName)) {
                    JsonObject info = new JsonObject();
                    info.addProperty("name", unresolvedName);
                    info.addProperty("type", "Unresolved Reference (Possible Lombok Generated)");

                    Object qualifier = JavaPsiBridge.invoke(
                            element, JavaPsiBridge.REFERENCE_EXPRESSION_GET_QUALIFIER);
                    if (qualifier != null) {
                        Object type = JavaPsiBridge.invoke(qualifier, JavaPsiBridge.EXPRESSION_GET_TYPE);
                        if (type != null) {
                            info.addProperty("receiverType",
                                    JavaPsiBridge.invokeString(type, JavaPsiBridge.TYPE_GET_PRESENTABLE_TEXT));
                        }
                    }

                    refs.add(info);
                    seen.add("unresolved:" + unresolvedName);
                }
            }
        }
    }

    private static JsonArray collectSelectedFunctions(PsiFile psiFile, Editor editor) {
        JsonArray functions = new JsonArray();
        try {
            SelectionModel selectionModel = editor.getSelectionModel();
            int startOffset = selectionModel.hasSelection()
                    ? selectionModel.getSelectionStart()
                    : editor.getCaretModel().getOffset();

            PsiElement startElem = psiFile.findElementAt(startOffset);
            if (startElem == null) {
                return functions;
            }

            PsiElement startMethod = JavaPsiBridge.parentOfType(startElem, JavaPsiBridge.PSI_METHOD);
            if (startMethod != null) {
                functions.add(buildFunctionJson(startMethod, true));
            }
        } catch (Exception e) {
            LOG.warn("Failed to collect functions: " + e.getMessage());
        }
        return functions;
    }

    private static JsonObject buildFunctionJson(PsiElement method, boolean isPrimary) {
        JsonObject json = new JsonObject();
        json.addProperty("name", getNamedName(method));
        json.addProperty("signature", getMethodSignature(method));
        json.addProperty("isPrimary", isPrimary);

        TextRange range = method.getTextRange();
        Document doc = PsiDocumentManager.getInstance(method.getProject()).getDocument(method.getContainingFile());
        if (doc != null && range != null) {
            int startLine = doc.getLineNumber(range.getStartOffset()) + 1;
            int endLine = doc.getLineNumber(range.getEndOffset()) + 1;
            json.addProperty("startLine", startLine);
            json.addProperty("endLine", endLine);
        }

        json.addProperty("content", method.getText());
        return json;
    }

    private static JsonObject collectExternalDependencies(
            PsiFile psiFile, JsonArray functions, Project project, Editor editor) {
        int offset = editor.getCaretModel().getOffset();
        PsiElement elem = psiFile.findElementAt(offset);
        return getRelatedDefinitions(psiFile, elem != null ? elem.getTextOffset() : 0, project);
    }

    private static JsonArray collectUsages(
            PsiFile psiFile, JsonArray functions, Project project, Editor editor) {
        JsonArray usages = new JsonArray();
        try {
            if (functions == null || functions.size() == 0) {
                return usages;
            }

            var firstFunction = functions.get(0);
            if (firstFunction == null || !firstFunction.isJsonObject()) {
                return usages;
            }
            var nameElement = firstFunction.getAsJsonObject().get("name");
            if (nameElement == null || nameElement.isJsonNull()) {
                return usages;
            }

            int offset = editor.getCaretModel().getOffset();
            PsiElement element = psiFile.findElementAt(offset);
            PsiElement method = JavaPsiBridge.parentOfType(element, JavaPsiBridge.PSI_METHOD);

            if (method != null) {
                SearchScope scope = GlobalSearchScope.projectScope(project);
                Query<PsiReference> query = ReferencesSearch.search(method, scope);

                int count = 0;
                for (PsiReference ref : query.findAll()) {
                    if (count++ > MAX_USAGES_LIMIT) {
                        break;
                    }

                    PsiElement refElem = ref.getElement();
                    PsiFile refFile = refElem.getContainingFile();
                    if (refFile == null || refFile.equals(psiFile)) {
                        continue;
                    }

                    VirtualFile vRefFile = refFile.getVirtualFile();
                    if (vRefFile == null) {
                        continue;
                    }

                    JsonObject usage = new JsonObject();
                    usage.addProperty("file", formatPath(vRefFile.getPath()));

                    Document doc = PsiDocumentManager.getInstance(project).getDocument(refFile);
                    if (doc != null) {
                        int line = doc.getLineNumber(refElem.getTextOffset()) + 1;
                        usage.addProperty("line", line);

                        int lineStart = doc.getLineStartOffset(line - 1);
                        int lineEnd = doc.getLineEndOffset(line - 1);
                        usage.addProperty("code", doc.getText(new TextRange(lineStart, lineEnd)).trim());
                    }

                    usages.add(usage);
                }
            }
        } catch (Exception e) {
            LOG.warn("Failed to collect usages: " + e.getMessage());
        }
        return usages;
    }

    private static JsonObject getRelatedDefinitions(PsiFile psiFile, int offset, Project project) {
        JsonObject definitions = new JsonObject();
        try {
            PsiElement element = psiFile.findElementAt(offset);
            if (element == null) {
                return definitions;
            }

            Set<Object> classesToResolve = new HashSet<>();

            // 1. Check parent method parameters
            PsiElement method = JavaPsiBridge.parentOfType(element, JavaPsiBridge.PSI_METHOD);
            if (method != null) {
                Object parameterList = JavaPsiBridge.invoke(method, JavaPsiBridge.METHOD_GET_PARAMETER_LIST);
                Object[] params = JavaPsiBridge.invokeArray(
                        parameterList, JavaPsiBridge.PARAMETER_LIST_GET_PARAMETERS);
                for (Object param : params) {
                    addClassFromType(JavaPsiBridge.invoke(param, JavaPsiBridge.VARIABLE_GET_TYPE),
                            classesToResolve, project);
                }
            }

            // 2. Check variables in scope
            PsiElement scope = JavaPsiBridge.parentOfType(element, JavaPsiBridge.PSI_CODE_BLOCK);
            if (scope != null) {
                Collection<PsiElement> vars = JavaPsiBridge.childrenOfType(
                        scope, JavaPsiBridge.PSI_VARIABLE);
                for (PsiElement var : vars) {
                    addClassFromType(JavaPsiBridge.invoke(var, JavaPsiBridge.VARIABLE_GET_TYPE),
                            classesToResolve, project);
                }
            }

            // 3. Check class fields
            PsiElement containingClass = JavaPsiBridge.parentOfType(element, JavaPsiBridge.PSI_CLASS);
            if (containingClass != null) {
                for (Object field : JavaPsiBridge.invokeArray(
                        containingClass, JavaPsiBridge.CLASS_GET_FIELDS)) {
                    addClassFromType(JavaPsiBridge.invoke(field, JavaPsiBridge.VARIABLE_GET_TYPE),
                            classesToResolve, project);
                }
            }

            // 4. Limit results
            int count = 0;
            for (Object cls : classesToResolve) {
                if (count >= MAX_RELATED_DEFINITIONS) {
                    break;
                }
                String qualifiedName = JavaPsiBridge.invokeString(cls, JavaPsiBridge.CLASS_GET_QUALIFIED_NAME);
                if (qualifiedName == null || definitions.has(qualifiedName)) {
                    continue;
                }

                JsonObject def = collectClassDetails(cls);
                if (def.size() > 0) {
                    definitions.add(qualifiedName, def);
                    count++;
                }
            }
        } catch (Exception e) {
            LOG.warn("Failed to get related definitions: " + e.getMessage());
        }
        return definitions;
    }

    private static void addClassFromType(Object type, Set<Object> classes, Project project) {
        if (type == null) {
            return;
        }
        Object cls = JavaPsiBridge.invoke(null, JavaPsiBridge.PSI_UTIL_RESOLVE_CLASS_IN_TYPE, type);
        if (cls != null && isProjectClass(cls, project)) {
            classes.add(cls);
        }
    }

    private static boolean isProjectClass(Object cls, Project project) {
        PsiElement element = JavaPsiBridge.castToPsiElement(cls);
        if (element == null) {
            return false;
        }
        PsiFile file = element.getContainingFile();
        if (file == null) {
            return false;
        }
        VirtualFile vFile = file.getVirtualFile();
        if (vFile == null) {
            return false;
        }
        return ProjectFileIndex.getInstance(project).isInContent(vFile);
    }

    private static JsonObject collectClassDetails(Object cls) {
        JsonObject details = new JsonObject();
        try {
            details.addProperty("name", JavaPsiBridge.invokeString(cls, JavaPsiBridge.CLASS_GET_QUALIFIED_NAME));

            // Check for Lombok
            JsonArray annotations = new JsonArray();
            Object modifierList = JavaPsiBridge.invoke(cls, JavaPsiBridge.MODIFIER_OWNER_GET_MODIFIER_LIST);
            if (modifierList != null) {
                for (Object ann : JavaPsiBridge.invokeArray(
                        modifierList, JavaPsiBridge.ANNOTATION_OWNER_GET_ANNOTATIONS)) {
                    String name = JavaPsiBridge.invokeString(ann, JavaPsiBridge.ANNOTATION_GET_QUALIFIED_NAME);
                    if (name != null) {
                        annotations.add(name);
                        if (name.contains("lombok")) {
                            details.addProperty("hasLombok", true);
                        }
                    }
                }
            }
            details.add("annotations", annotations);

            // Add file path
            PsiElement clsElement = JavaPsiBridge.castToPsiElement(cls);
            PsiFile containingFile = clsElement != null ? clsElement.getContainingFile() : null;
            if (containingFile != null) {
                VirtualFile vFile = containingFile.getVirtualFile();
                if (vFile != null) {
                    details.addProperty("file", formatPath(vFile.getPath()));
                }
            }

            // Fields
            JsonArray fields = new JsonArray();
            for (Object field : JavaPsiBridge.invokeArray(cls, JavaPsiBridge.CLASS_GET_FIELDS)) {
                if (!JavaPsiBridge.invokeBoolean(
                        field, JavaPsiBridge.MODIFIER_OWNER_HAS_MODIFIER_PROPERTY, MODIFIER_STATIC)) {
                    StringBuilder sb = new StringBuilder();
                    Object fieldModifiers = JavaPsiBridge.invoke(
                            field, JavaPsiBridge.MODIFIER_OWNER_GET_MODIFIER_LIST);
                    if (fieldModifiers != null) {
                        for (Object ann : JavaPsiBridge.invokeArray(
                                fieldModifiers, JavaPsiBridge.ANNOTATION_OWNER_GET_ANNOTATIONS)) {
                            String qName = JavaPsiBridge.invokeString(
                                    ann, JavaPsiBridge.ANNOTATION_GET_QUALIFIED_NAME);
                            if (qName != null && (qName.contains("lombok") || qName.startsWith("Lombok"))) {
                                sb.append("@").append(qName.substring(qName.lastIndexOf('.') + 1)).append(" ");
                            }
                        }
                    }
                    Object fieldType = JavaPsiBridge.invoke(field, JavaPsiBridge.VARIABLE_GET_TYPE);
                    sb.append(getNamedName(field)).append(": ").append(
                            JavaPsiBridge.invokeString(fieldType, JavaPsiBridge.TYPE_GET_PRESENTABLE_TEXT));
                    fields.add(sb.toString());
                }
            }
            if (fields.size() > 0) {
                details.add("fields", fields);
            }

            // Methods
            JsonArray methods = new JsonArray();
            for (Object m : JavaPsiBridge.invokeArray(cls, JavaPsiBridge.CLASS_GET_METHODS)) {
                if (JavaPsiBridge.invokeBoolean(m, JavaPsiBridge.METHOD_IS_CONSTRUCTOR)) {
                    continue;
                }
                if (JavaPsiBridge.invokeBoolean(
                        m, JavaPsiBridge.MODIFIER_OWNER_HAS_MODIFIER_PROPERTY, MODIFIER_PUBLIC)) {
                    methods.add(getMethodSignature(m));
                }
            }
            if (methods.size() > 0) {
                details.add("methods", methods);
            }

        } catch (Exception e) {
            // Ignore individual class failures
        }
        return details;
    }

    private static String formatPath(String path) {
        if (path == null) {
            return null;
        }
        if (System.getProperty("os.name").toLowerCase().contains("win")) {
            return path.replace('/', '\\');
        }
        return path;
    }
}
